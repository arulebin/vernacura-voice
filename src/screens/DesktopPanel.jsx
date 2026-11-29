// Desktop layout: on a laptop (1024 px and wider) the app sits in a phone frame on
// the right and this panel explains the product on the left. Below 1024 px the
// shell's wrappers are display: contents and the panel is hidden, so phones get
// exactly the layout they had before. Styles: src/desktop.css.

import { useEffect, useRef } from 'react';
import LangToggle from './LangToggle.jsx';

const STEP_FOR_SCREEN = { words: 1, add: 1, practice: 2, summary: 3 };

function MicIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7" />
    </svg>
  );
}

function StarsIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 3.5l2.6 5.3 5.8.8-4.2 4.1 1 5.8L12 16.8l-5.2 2.7 1-5.8-4.2-4.1 5.8-.8z" />
    </svg>
  );
}

function VoiceNoteIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v8a2.5 2.5 0 0 1-2.5 2.5H11l-4.5 3.5V17h0A2.5 2.5 0 0 1 4 14.5z" />
      <path d="M8.5 10.5v0M11 8.5v4M13.5 7.5v6M16 9.5v2" />
    </svg>
  );
}

const STEPS = [
  {
    n: 1,
    Icon: MicIcon,
    title: 'The parent records a word',
    body: (
      <>
        <span lang="ta">பால்</span> (paal, milk). It becomes the target, so the family&rsquo;s own dialect is the
        right answer.
      </>
    ),
    quote: { ta: 'சரியா இருக்கா?', en: 'Does it sound right?' },
  },
  {
    n: 2,
    Icon: StarsIcon,
    title: 'The child says it back',
    body: <>The phone checks it against the parent&rsquo;s voice and answers in Tamil or English, with stars.</>,
    quote: { ta: 'சூப்பர்! நல்லா சொல்லிட்ட!', en: 'Super! You said it well!', stars: true },
  },
  {
    n: 3,
    Icon: VoiceNoteIcon,
    title: 'The parent sends a voice note',
    body: <>The therapist listens and replies by voice.</>,
    quote: { ta: 'தெரபிஸ்டுக்கு அனுப்பட்டுமா?', en: 'Send it to the therapist?' },
  },
];

const FACTS = ['Tamil or English', 'Scored in any language', 'Checked on the phone, no API keys', 'Open source'];

// What the parent says, in the app language: Tamil words in Tamil mode, English in English mode.
const SAY = {
  ta: { yes: '“சரி”', no: '“இல்ல”', next: '“அடுத்தது” (next)', again: '“மறுபடியும்” (again)' },
  en: { yes: '“yes”', no: '“no”', next: '“next”', again: '“again”' },
};

function tipFor(screen, child, lang = 'ta') {
  const w = SAY[lang] || SAY.ta;
  switch (screen) {
    case 'words':
    case 'add':
      return {
        label: 'Recording a word',
        text: `Hands free: the parent says the word twice, hears it back, then says ${w.yes} to save it or ${w.no} to record again.`,
      };
    case 'practice':
      return {
        label: 'Practice',
        text: `${child} sees only stars, never numbers. After the feedback the parent can say ${w.next} or ${w.again}, hands free.`,
      };
    case 'summary':
      return {
        label: 'After the session',
        text: `The parent sees the scores for each word. Nothing is uploaded until the parent says ${w.yes} to send.`,
      };
    case 'onboarding':
      return {
        label: 'First visit',
        text: `A short setup, spoken in ${lang === 'en' ? 'English' : 'Tamil'}: the language, the child’s name, then the parent’s consent before anything is recorded.`,
      };
    case 'consent':
      return {
        label: 'Consent first',
        text: `Nothing is recorded until the parent says ${w.yes} or taps ✓.`,
      };
    case 'progress':
      return {
        label: 'Progress',
        text: 'Practice days over five weeks, and each word’s best score per session. All read from this phone.',
      };
    case 'settings':
      return {
        label: 'Settings',
        text: 'The app language, the English text and the parent-voice check are all set here.',
      };
    case 'therapist':
      return {
        label: 'Therapist view',
        text: 'Sessions grouped by family code, a score chart per word, the parent’s note, and a voice reply.',
      };
    default:
      return {
        label: 'On the phone',
        text: `Record a word, then start a session of 5 words. The parent runs it by speaking ${lang === 'en' ? 'English' : 'Tamil'}.`,
      };
  }
}

// Tamil spans inside English sentences get lang="ta" so they use the Tamil font.
function Mixed({ text }) {
  const parts = text.split(/(“[^”]*[஀-௿][^”]*”)/);
  return parts.map((p, i) =>
    /[஀-௿]/.test(p) ? (
      <span key={i} lang="ta">
        {p}
      </span>
    ) : (
      p
    ),
  );
}

export default function DesktopPanel({ screen = 'home', onTrySample, onStart, hasWords, childName, lang = 'ta', onLang }) {
  const active = STEP_FOR_SCREEN[screen] || 0;
  const compact = screen === 'therapist';
  const child = childName ? childName : 'Your child';
  const tip = tipFor(screen, child, lang);
  const showActions = screen === 'home' || screen === 'words' || screen === 'summary';
  const showSample = showActions && !hasWords && typeof onTrySample === 'function';
  const showStart = showActions && hasWords && typeof onStart === 'function';

  return (
    <aside className={`dk-panel${compact ? ' is-compact' : ''}`} lang="en" aria-label="About Vernacura voice">
      <div className="dk-inner">
        <header className="dk-brand">
          <h2 className="dk-wordmark">
            Vernacura <span className="dk-accent">voice</span>
          </h2>
          <p className="dk-wordmark-ta" lang="ta">
            வெர்னகுரா
          </p>
        </header>

        <p className="dk-pitch">
          Speech practice at home, in the parent&rsquo;s own voice
          <span className="dk-pitch-ta" lang="ta">
            வீட்டிலேயே பேச்சுப் பயிற்சி, பெற்றோரின் சொந்தக் குரலில்
          </span>
        </p>

        {onLang && !compact && (
          <div className="dk-reviewer">
            <LangToggle lang={lang} onChange={onLang} className="dk-lang" />
            <p className="dk-reviewer-tip">
              Don&rsquo;t speak Tamil? Record any word in your own language as the parent (for example
              &ldquo;apple&rdquo;), then say it back as the child. The check compares sounds, not words, so it works
              in any language.
            </p>
          </div>
        )}

        {(showSample || showStart) && (
          <div className="dk-actions">
            {showSample && (
              <button type="button" className="dk-btn dk-btn-primary" onClick={onTrySample}>
                Try a sample family
              </button>
            )}
            {showStart && (
              <button type="button" className="dk-btn dk-btn-start" onClick={onStart}>
                <span aria-hidden="true">▶</span> Start practice
              </button>
            )}
          </div>
        )}

        {!compact && (
          <ol className={`dk-steps${active ? ' has-active' : ''}`}>
            {STEPS.map(({ n, Icon, title, body, quote }) => (
              <li key={n} className={`dk-step${active === n ? ' is-active' : ''}`} aria-current={active === n ? 'step' : undefined}>
                <span className="dk-num" aria-hidden="true">
                  {n}
                </span>
                <div className="dk-step-body">
                  <h3 className="dk-step-title">
                    <span className="dk-icon">
                      <Icon />
                    </span>
                    {title}
                    {active === n && <span className="dk-here">Now</span>}
                  </h3>
                  <p className="dk-step-text">{body}</p>
                  <p className="dk-quote">
                    <span lang="ta">{quote.ta}</span>
                    {quote.stars && (
                      <span className="dk-stars" aria-label="3 stars">
                        ★★★
                      </span>
                    )}
                    <span className="dk-quote-en">{quote.en}</span>
                  </p>
                </div>
              </li>
            ))}
          </ol>
        )}

        {!compact && (
          <p className="dk-why">
            <strong>Why voice?</strong> A tap can&rsquo;t tell how a child said a word. Only voice can.
          </p>
        )}

        <p className={`dk-tip${screen === 'home' ? ' is-home' : ''}`} key={screen} role="status">
          <span className="dk-tip-label">{tip.label}</span>
          <span className="dk-tip-text">
            <Mixed text={tip.text} />
          </span>
        </p>

        <ul className="dk-facts" aria-label="Facts">
          {FACTS.map((f) => (
            <li key={f}>{f}</li>
          ))}
        </ul>
      </div>
    </aside>
  );
}

/**
 * Optional wrapper: the panel plus the phone frame. Resets the frame's scroll
 * position when the screen changes (window.scrollTo cannot reach it on desktop).
 */
export function DesktopShell({ screen = 'home', children, ...panelProps }) {
  const frameRef = useRef(null);
  useEffect(() => {
    if (frameRef.current) frameRef.current.scrollTop = 0;
  }, [screen]);
  return (
    <div className={`dk-shell${screen === 'therapist' ? ' is-wide' : ''}`}>
      <DesktopPanel screen={screen} {...panelProps} />
      <div className="dk-stage">
        <div className="dk-app" ref={frameRef}>
          {children}
        </div>
      </div>
    </div>
  );
}
