// The therapist's suggested words for one family, saved with the PIN. Search and a category
// filter narrow the grid; words the family has practised with their own recording are marked.
import { useEffect, useId, useState } from 'react';
import { CATEGORIES, WORDS } from '../../data/words.js';
import { getWordList } from '../../api.js';
import { apiFetch, AuthError, MAX_WORD_LIST, networkMessage, plural, recordedWordIds } from './lib.js';

const CATEGORY_ORDER = CATEGORIES.map((c) => c.id);
const CATEGORY_LABEL = Object.fromEntries(CATEGORIES.map((c) => [c.id, c.en]));
const categoryLabel = (cat) => CATEGORY_LABEL[cat] || cat.charAt(0).toUpperCase() + cat.slice(1);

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
      label: categoryLabel(cat),
      words: [...words].sort((a, b) => (Number(a.level) || 0) - (Number(b.level) || 0)),
    }));
}

const norm = (v) => (typeof v === 'string' ? v.normalize('NFC').toLowerCase().trim() : '');

/** Matches the Tamil, the transliteration, the English or another written form of the word. */
function matches(w, query) {
  if (!query) return true;
  const fields = [w.ta, w.roman, w.en, w.label, ...(Array.isArray(w.alt) ? w.alt : [])].map(norm);
  const squash = (s) => s.replace(/[\s-]+/g, '');
  return fields.some((f) => f && (f.includes(query) || squash(f).includes(squash(query))));
}

export default function WordListEditor({ family, pin, sessions = [], onAuthFail }) {
  const [status, setStatus] = useState('loading'); // loading | ready | failed
  const [selected, setSelected] = useState(() => new Set());
  const [savedList, setSavedList] = useState([]);
  const [saving, setSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const [message, setMessage] = useState(null); // { kind: 'ok' | 'error', text }
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('all');
  const searchId = useId();
  const groups = wordGroups();
  const known = new Set(WORDS.map((w) => w && w.id));
  const recorded = recordedWordIds(sessions);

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
  const q = norm(query);
  const filtering = Boolean(q) || category !== 'all';
  const shown = groups
    .filter((g) => category === 'all' || g.cat === category)
    .map((g) => ({ ...g, words: g.words.filter((w) => matches(w, q)) }))
    .filter((g) => g.words.length);
  const shownIds = new Set(shown.flatMap((g) => g.words.map((w) => w.id)));
  const hiddenChosen = [...selected].filter((id) => known.has(id) && !shownIds.has(id)).length;

  const changed = () => {
    setMessage(null);
    setJustSaved(false);
  };

  const toggle = (id) => {
    changed();
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else if (next.size < MAX_WORD_LIST) next.add(id);
      return next;
    });
  };

  const setGroup = (words, on) => {
    changed();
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
    changed();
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
      setJustSaved(true);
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
        <p className="th-muted" role="status">
          Loading the word list…
        </p>
      </div>
    );
  }
  if (status === 'failed') {
    return (
      <div className="th-card">
        <p className="th-alert th-alert--error" role="alert">
          Could not load this family's word list.{' '}
          <button type="button" className="th-link" onClick={() => setAttempt((n) => n + 1)}>
            Try again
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
      {recorded.size ? (
        <p className="th-muted">
          <span className="th-pick__rec">recorded by the family</span> marks the {plural(recorded.size, 'word')} this
          family has practised with their own recording, from the sessions they sent.
        </p>
      ) : null}

      <div className="th-filter">
        <label className="th-filter__search" htmlFor={searchId}>
          <span className="th-sr">Search words</span>
          <input
            id={searchId}
            type="search"
            className="th-search"
            placeholder="Search Tamil, transliteration or English"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            autoComplete="off"
            spellCheck={false}
          />
        </label>
        <div className="th-seg" role="group" aria-label="Category">
          {[{ id: 'all', en: 'All' }, ...CATEGORIES].map((c) => (
            <button
              key={c.id}
              type="button"
              className={`th-seg__btn${category === c.id ? ' is-on' : ''}`}
              aria-pressed={category === c.id}
              onClick={() => setCategory(c.id)}
            >
              {c.en}
            </button>
          ))}
        </div>
      </div>

      {!shown.length ? (
        <p className="th-muted" role="status">
          No words match{q ? ` “${query.trim()}”` : ''}
          {category !== 'all' ? ` in ${categoryLabel(category)}` : ''}.{' '}
          <button
            type="button"
            className="th-link"
            onClick={() => {
              setQuery('');
              setCategory('all');
            }}
          >
            Show all words
          </button>
        </p>
      ) : null}

      {shown.map((g) => {
        const allOn = g.words.length > 0 && g.words.every((w) => selected.has(w.id));
        return (
          <fieldset key={g.cat} className="th-picker__group">
            <legend>
              {g.label}
              <button type="button" className="th-link th-picker__all" onClick={() => setGroup(g.words, !allOn)}>
                {allOn ? 'Untick all' : 'Tick all'}
              </button>
            </legend>
            <div className="th-picker__grid">
              {g.words.map((w) => {
                const on = selected.has(w.id);
                const rec = recorded.has(w.id);
                return (
                  <label key={w.id} className={`th-pick${on ? ' is-on' : ''}`}>
                    <input type="checkbox" checked={on} disabled={!on && full} onChange={() => toggle(w.id)} />
                    <span className="th-pick__emoji" aria-hidden="true">
                      {w.emoji || '🔤'}
                    </span>
                    <span className="th-pick__text">
                      <span lang="ta">{w.ta || w.label || w.id}</span>
                      {w.en ? <small>{w.en}</small> : null}
                      {rec ? <small className="th-pick__rec">recorded by the family</small> : null}
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>
        );
      })}
      {filtering && hiddenChosen ? (
        <p className="th-muted">{plural(hiddenChosen, 'chosen word')} hidden by the search or filter (still kept).</p>
      ) : null}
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
        <span className="th-picker__count">
          <strong>{plural(selected.size, 'word')} chosen</strong>
          <span className="th-muted"> · max {MAX_WORD_LIST}</span>
          {dirty ? <span className="th-picker__dirty"> · not saved yet</span> : null}
          {!dirty && justSaved ? <span className="th-picker__saved"> Saved ✓</span> : null}
        </span>
        <div className="th-actions">
          <button
            type="button"
            className="th-btn th-btn--ghost"
            onClick={() => {
              setSelected(new Set(savedList));
              changed();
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
