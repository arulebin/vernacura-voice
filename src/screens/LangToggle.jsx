// The app language switch, "தமிழ் | EN": on the Home header, in Settings and on the
// laptop panel. The first-run setup has its own big version (Onboarding.jsx, LangStep).

export default function LangToggle({ lang = 'ta', onChange, className = '' }) {
  const pick = (l) => {
    if (l !== lang) onChange?.(l);
  };
  return (
    <div className={`lang-toggle ${className}`.trim()} role="group" aria-label="App language, ஆப் மொழி">
      <button
        type="button"
        className={lang === 'ta' ? 'is-on' : ''}
        aria-pressed={lang === 'ta'}
        lang="ta"
        onClick={() => pick('ta')}
      >
        தமிழ்
      </button>
      <button
        type="button"
        className={lang === 'en' ? 'is-on' : ''}
        aria-pressed={lang === 'en'}
        aria-label="English"
        lang="en"
        onClick={() => pick('en')}
      >
        EN
      </button>
    </div>
  );
}
