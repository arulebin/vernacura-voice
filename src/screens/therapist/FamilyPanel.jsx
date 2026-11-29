// One family: Trend and Word list tabs.
import { FAMILY_RE, reRecordWords, sampleState } from './lib.js';
import { ReRecordCallout, SampleBanner } from './Flags.jsx';
import TrendView from './TrendView.jsx';
import WordListEditor from './WordListEditor.jsx';

export default function FamilyPanel({ family, tab, sessions, pin, onTab, onClose, onOpen, onAuthFail }) {
  const canPick = FAMILY_RE.test(family);
  const current = tab === 'words' && canPick ? 'words' : 'trend';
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
          <div className="th-muted">
            {sessions.length} session{sessions.length === 1 ? '' : 's'}
          </div>
        </div>
      </div>
      <SampleBanner state={familySample} scope="family" />
      <ReRecordCallout words={reRecordWords(sessions)} scope="family" />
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
        <WordListEditor key={family} family={family} pin={pin} sessions={sessions} onAuthFail={onAuthFail} />
      )}
    </section>
  );
}
