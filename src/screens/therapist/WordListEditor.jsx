// The therapist's suggested words for one family, saved with the PIN.
import { useEffect, useState } from 'react';
import { WORDS } from '../../data/words.js';
import { getWordList } from '../../api.js';
import { apiFetch, AuthError, MAX_WORD_LIST, networkMessage } from './lib.js';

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

export default function WordListEditor({ family, pin, onAuthFail }) {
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
