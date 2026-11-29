// Tags and notes for results that need a second look before reading the score.
import { MATCHED_LABEL, OVERRIDE_LABEL, RERECORD_ADVICE, SAMPLE_LABEL } from './lib.js';

/** Small inline tag on a word or row. */
export function SampleTag({ short = false }) {
  return (
    <span className="th-tag th-tag--sample" title={SAMPLE_LABEL}>
      {short ? 'sample voice' : SAMPLE_LABEL}
    </span>
  );
}

/** Banner above a session or family whose scores used the sample voice. state: 'all' | 'some'. */
export function SampleBanner({ state, scope = 'session' }) {
  if (state !== 'all' && state !== 'some') return null;
  const who =
    scope === 'family'
      ? state === 'all'
        ? 'Every session from this family'
        : 'Some sessions from this family'
      : state === 'all'
        ? 'This session'
        : 'Some words in this session';
  return (
    <div className="th-alert th-alert--sample" role="note">
      <strong>{SAMPLE_LABEL}.</strong> {who} compared the child with the app's sample family, a synthetic voice, so
      those scores say little about progress. They are shown faded.
    </div>
  );
}

export function OverrideTag() {
  return (
    <span className="th-tag th-tag--override" title="The parent said this try was right">
      {OVERRIDE_LABEL}
    </span>
  );
}

export function MatchedTag() {
  return (
    <span
      className="th-tag th-tag--matched"
      title="The best score came from comparing with a child attempt the parent approved earlier, not the parent's own recording"
    >
      ◇ {MATCHED_LABEL}
    </span>
  );
}

/**
 * Words whose best score came from an approved child attempt, with what to tell the family.
 * words: reRecordWords() output.
 */
export function ReRecordCallout({ words, scope = 'session' }) {
  if (!words || !words.length) return null;
  return (
    <div className="th-alert th-alert--matched" role="note">
      <strong>
        {words.length === 1 ? 'One word' : `${words.length} words`} scored against an earlier approved attempt
        {scope === 'family' ? " in this family's sessions" : ''}.
      </strong>{' '}
      {RERECORD_ADVICE}
      <ul className="th-rerecord">
        {words.map((w) => (
          <li key={w.wordId}>
            <span className="th-word">
              <span aria-hidden="true">{w.emoji}</span> <span lang="ta">{w.label}</span>
            </span>
            {w.en ? <span className="th-muted"> ({w.en})</span> : null}
            {scope === 'family' && w.count > 1 ? <span className="th-muted"> · {w.count} sessions</span> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
