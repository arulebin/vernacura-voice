// One family: its sessions, the Trend and the Word list, as tabs.
import { FAMILY_RE, plural, reRecordWords, sampleState, timeOf } from './lib.js';
import { ReRecordCallout, SampleBanner } from './Flags.jsx';
import { SessionRow } from './FamilyList.jsx';
import TrendView from './TrendView.jsx';
import WordListEditor from './WordListEditor.jsx';

export default function FamilyPanel({ family, tab, sessions, pin, onTab, onClose, onOpen, onAuthFail }) {
  const canPick = FAMILY_RE.test(family);
  const tabs = [
    { id: 'sessions', label: 'Sessions' },
    { id: 'trend', label: 'Trend' },
    ...(canPick ? [{ id: 'words', label: 'Word list' }] : []),
  ];
  const current = tabs.some((t) => t.id === tab) ? tab : 'trend';
  const sorted = [...sessions].sort((a, b) => timeOf(b && b.startedAt) - timeOf(a && a.startedAt));
  // Arrow keys move between tabs, as in any tab list.
  const onTabKey = (e) => {
    const i = tabs.findIndex((t) => t.id === current);
    let next = -1;
    if (e.key === 'ArrowRight') next = (i + 1) % tabs.length;
    else if (e.key === 'ArrowLeft') next = (i - 1 + tabs.length) % tabs.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = tabs.length - 1;
    if (next < 0) return;
    e.preventDefault();
    onTab(tabs[next].id);
    const el = document.getElementById(`th-tab-${tabs[next].id}`);
    if (el) el.focus();
  };
  const states = sessions.map(sampleState);
  const familySample = states.every((x) => x === 'all') && states.length ? 'all' : states.some((x) => x !== 'none') ? 'some' : 'none';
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
          <div className="th-muted">{plural(sessions.length, 'session')}</div>
        </div>
      </div>
      <SampleBanner state={familySample} scope="family" />
      <ReRecordCallout words={reRecordWords(sessions)} scope="family" />
      <div className="th-tabs" role="tablist" aria-label="Family views" onKeyDown={onTabKey}>
        {tabs.map((t) => (
          <button
            key={t.id}
            id={`th-tab-${t.id}`}
            type="button"
            role="tab"
            aria-selected={current === t.id}
            aria-controls="th-family-panel"
            tabIndex={current === t.id ? 0 : -1}
            className={`th-tab${current === t.id ? ' is-on' : ''}`}
            onClick={() => onTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div id="th-family-panel" role="tabpanel" aria-labelledby={`th-tab-${current}`}>
        {current === 'sessions' ? (
          sorted.length ? (
            <ul className="th-rows th-rows--panel">
              {sorted.map((s) => (
                <SessionRow key={s.id} session={s} onOpen={onOpen} />
              ))}
            </ul>
          ) : (
            <div className="th-card th-center">
              <p className="th-muted">No sessions from this family yet.</p>
            </div>
          )
        ) : null}
        {current === 'trend' ? <TrendView sessions={sessions} pin={pin} onOpen={onOpen} onAuthFail={onAuthFail} /> : null}
        {current === 'words' ? (
          <WordListEditor key={family} family={family} pin={pin} sessions={sessions} onAuthFail={onAuthFail} />
        ) : null}
      </div>
    </section>
  );
}
