// Tags and notes for results that need a second look before reading the score.
import { SAMPLE_LABEL } from './lib.js';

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
