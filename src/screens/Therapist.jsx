// Therapist screen (module E). PIN gate -> sessions grouped by family -> session detail with a
// per-word score chart, the parent's note, best-attempt clips and a recorded voice reply.
// Per family there is also a Trend view (best score per word across sessions, sessions per
// week, latest note) and a Word list picker (the words suggested to that family).
// Talks to the server API directly with fetch; every PIN-protected call sends x-therapist-pin.
// The parts live in ./therapist/.
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch, AuthError, networkMessage, readPin, writePin } from './therapist/lib.js';
import ThBoundary from './therapist/ThBoundary.jsx';
import PinForm from './therapist/PinForm.jsx';
import FamilyList from './therapist/FamilyList.jsx';
import SessionDetail from './therapist/SessionDetail.jsx';
import FamilyPanel from './therapist/FamilyPanel.jsx';
import './therapist.css';

const familyOf = (s) => String((s && s.family) || 'unknown');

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

  // Opening a session from the list puts its family underneath, so "← Family" leads there.
  const openSession = useCallback(
    (id) => {
      const s = sessions.find((x) => x && x.id === id);
      if (!s) return;
      setFamilyView((v) => (v && v.family === familyOf(s) ? v : { family: familyOf(s), tab: 'sessions' }));
      setSelectedId(id);
    },
    [sessions],
  );
  const allFamilies = useCallback(() => {
    setSelectedId(null);
    setFamilyView(null);
  }, []);

  // A new view starts at its top, not wherever the last one was scrolled to.
  const rootRef = useRef(null);
  const viewKey = `${pin ? 1 : 0}|${selectedId || ''}|${familyView ? familyView.family : ''}`;
  useEffect(() => {
    const el = rootRef.current;
    if (el && el.getBoundingClientRect().top < 0 && el.scrollIntoView) el.scrollIntoView({ block: 'start' });
  }, [viewKey]);

  let body;
  if (!pin) {
    body = booting ? (
      <div className="th-card th-center">
        <p className="th-muted">Checking PIN…</p>
      </div>
    ) : (
      <PinForm busy={pinBusy} error={pinError} onSubmit={tryPin} />
    );
  } else if (selected) {
    body = (
      <ThBoundary key={selected.id}>
        <SessionDetail
          session={selected}
          pin={pin}
          onClose={() => setSelectedId(null)}
          onAllFamilies={allFamilies}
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
          sessions={sessions.filter((s) => s && familyOf(s) === familyView.family)}
          pin={pin}
          onTab={(tab) => setFamilyView((v) => (v ? { ...v, tab } : v))}
          onClose={allFamilies}
          onOpen={openSession}
          onAuthFail={onAuthFail}
        />
      </ThBoundary>
    );
  } else {
    body = (
      <ThBoundary>
        <FamilyList
          sessions={sessions}
          loading={loading}
          error={listError}
          onRefresh={refresh}
          onOpen={openSession}
          onFamily={(family, tab) => setFamilyView({ family, tab })}
        />
      </ThBoundary>
    );
  }

  return (
    <div className="th-root" ref={rootRef}>
      <header className="th-header">
        <button type="button" className="th-btn th-btn--ghost" onClick={() => onBack && onBack()}>
          ← Home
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
