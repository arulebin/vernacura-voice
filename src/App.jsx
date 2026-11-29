// App shell: routes by a state string (no router library), owns settings, the
// family code, the open microphone, the word list and the first-run profile
// (child's name, recording consent: src/data/sample.js).
// Routes: onboarding | consent | home | words | add:<wordId> | practice | summary |
//         progress | settings | therapist
// Every route is also a hash in the browser history (src/route.js), so the phone's Back
// button moves within the app. Leaving a practice session (Back, End) asks first, in-page.
// Recording routes (words, add:*, practice) need the parent's consent first; without
// it they open the consent step and continue to the route once the parent agrees.

import { useCallback, useEffect, useRef, useState } from 'react';
import Home from './screens/Home.jsx';
import AddWord from './screens/AddWord.jsx';
import Practice from './screens/Practice.jsx';
import Summary from './screens/Summary.jsx';
import Settings from './screens/Settings.jsx';
import Therapist from './screens/Therapist.jsx';
import Progress from './screens/Progress.jsx';
import Onboarding from './screens/Onboarding.jsx';
import { DesktopShell } from './screens/DesktopPanel.jsx';
import { Mic } from './audio/recorder.js';
import { playPcm } from './audio/player.js';
import { WORDS } from './data/words.js';
import { getWords } from './store/db.js';
import { isOnboarded, markOnboarded, readChild, readConsent, hasConsent, loadSampleFamily } from './data/sample.js';
import { normaliseLang, setAppLang } from './data/lang.js';
import { hashFor, routeFromHash, landingRoute } from './route.js';
import { askPersistentStorage } from './store/persist.js';
import { FAMILY_CHANGED_EVENT } from './store/family.js';
import { LangContext } from './data/ui-text.js';
import './desktop.css';

const SETTINGS_KEY = 'vernacura.settings';
const FAMILY_KEY = 'vernacura.family';
// lang: 'ta' (default) | 'en', the app language (src/data/lang.js).
// showNumbers: the parent sees stars by default; on, the 0–100 score is shown next to them.
const DEFAULT_SETTINGS = { pitchCheck: true, showEnglish: true, lang: 'ta', showNumbers: false };

function loadSettings() {
  let s;
  try {
    s = { ...DEFAULT_SETTINGS, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') };
  } catch {
    s = { ...DEFAULT_SETTINGS };
  }
  s.lang = normaliseLang(s.lang);
  setAppLang(s.lang);
  return s;
}

const usesMic = (route) => route === 'practice' || route === 'summary' || route === 'words' || route.startsWith('add:');
const needsConsent = (route) => route === 'practice' || route === 'words' || route.startsWith('add:');

export function newFamilyCode() {
  const n = crypto.getRandomValues(new Uint32Array(1))[0] % 1e6;
  return String(n).padStart(6, '0');
}

function loadFamily() {
  let code = null;
  try {
    code = localStorage.getItem(FAMILY_KEY);
  } catch {
    /* storage blocked */
  }
  if (!/^\d{6}$/.test(code || '')) {
    code = newFamilyCode();
    try {
      localStorage.setItem(FAMILY_KEY, code);
    } catch {
      /* keeps working for this visit */
    }
  }
  return code;
}

const readProfile = () => ({ child: readChild(), consent: readConsent() });

// Where the app opens: the hash's route when it can be reopened (src/route.js), through
// the consent step when that route records.
function initialRoute() {
  let hash = '';
  try {
    hash = window.location.hash;
  } catch {
    /* no location */
  }
  const r = landingRoute(routeFromHash(hash), { onboarded: isOnboarded() });
  if (needsConsent(r) && !hasConsent()) return { route: 'consent', after: r };
  return { route: r, after: 'home' };
}

function writeHistory(route, replace) {
  try {
    const url = hashFor(route);
    if (replace) window.history.replaceState({ vr: route }, '', url);
    else if (window.location.hash !== url) window.history.pushState({ vr: route }, '', url);
  } catch {
    /* history blocked (sandboxed frame): routing still works in memory */
  }
}

export default function App() {
  const [init] = useState(initialRoute);
  const [route, setRoute] = useState(init.route);
  const [settings, setSettings] = useState(loadSettings);
  const [family, setFamily] = useState(loadFamily);
  const [profile, setProfile] = useState(readProfile);
  const [words, setWords] = useState(() => WORDS.map((w) => ({ ...w, label: w.ta, refs: [] })));
  const [session, setSession] = useState(null);
  const [micError, setMicError] = useState('');
  const micRef = useRef(null);
  const afterConsent = useRef(init.after); // where the consent step continues to
  const routeRef = useRef(init.route);
  const sessionRef = useRef(null);
  sessionRef.current = session;
  // Set by Practice while a session runs: asks the parent (in-page) before leaving it.
  const leaveGuard = useRef(null);
  const registerLeave = useCallback((fn) => {
    leaveGuard.current = fn || null;
  }, []);

  const reloadWords = useCallback(async () => {
    let saved = [];
    try {
      saved = await getWords();
    } catch {
      saved = [];
    }
    const byId = new Map(saved.map((w) => [w.id, w]));
    setWords(
      WORDS.map((w) => {
        const s = byId.get(w.id);
        // extras/slots mark approved child attempts (db.js getWords): the scorer and the
        // record screen need them.
        return { ...w, label: s?.label || w.ta, refs: s?.refs || [], extras: s?.extras || [], slots: s?.slots || [] };
      }),
    );
  }, []);

  const refreshProfile = useCallback(() => setProfile(readProfile()), []);

  // The server gave this phone a new family code (the old one belonged to another phone):
  // show the new one everywhere.
  useEffect(() => {
    const onChanged = (e) => {
      const code = e?.detail?.family;
      if (/^\d{6}$/.test(code || '')) setFamily(code);
    };
    window.addEventListener(FAMILY_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(FAMILY_CHANGED_EVENT, onChanged);
  }, []);

  useEffect(() => {
    reloadWords();
  }, [reloadWords]);

  useEffect(() => () => micRef.current?.close(), []);

  // The mic is only needed on practice, summary and the word screens. Leaving them
  // releases it (the browser's recording indicator goes off); ensureMic() reopens it.
  useEffect(() => {
    if (usesMic(route) || !micRef.current) return;
    micRef.current.close();
    micRef.current = null;
  }, [route]);

  const updateSettings = useCallback((patch) => {
    setSettings((s) => {
      const next = { ...s, ...patch };
      try {
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
      } catch {
        /* ignore */
      }
      return next;
    });
  }, []);

  const setLang = useCallback((l) => updateSettings({ lang: normaliseLang(l) }), [updateSettings]);

  const updateFamily = useCallback((code) => {
    if (!/^\d{6}$/.test(code)) return false;
    try {
      localStorage.setItem(FAMILY_KEY, code);
    } catch {
      /* ignore */
    }
    setFamily(code);
    return true;
  }, []);

  /** Call from a tap: unlocks audio output and opens the microphone once. */
  const ensureMic = useCallback(async () => {
    playPcm(new Float32Array(160)).catch(() => {}); // silent: satisfies autoplay rules
    if (micRef.current) return micRef.current;
    try {
      micRef.current = await Mic.open();
      setMicError('');
      return micRef.current;
    } catch (e) {
      setMicError(e?.message || 'Microphone blocked');
      return null;
    }
  }, []);

  const navigate = useCallback((r, { replace = false } = {}) => {
    routeRef.current = r;
    setRoute(r);
    writeHistory(r, replace);
    window.scrollTo?.(0, 0);
  }, []);

  /**
   * Opens a route. opts.replace swaps the current history entry instead of adding one
   * (consent → its target, practice → summary), so Back never lands on a finished step.
   * opts.force skips the practice leave check (Practice itself, when the session is over).
   */
  const go = useCallback(
    (r, opts = {}) => {
      if (routeRef.current === 'practice' && r !== 'practice' && leaveGuard.current && !opts.force) {
        leaveGuard.current();
        return;
      }
      if (r === 'consent') {
        afterConsent.current = 'settings'; // only Settings opens the consent step directly
      } else if (needsConsent(r) && !hasConsent()) {
        afterConsent.current = r;
        r = 'consent';
      }
      navigate(r, opts);
    },
    [navigate],
  );

  // The first entry gets this route's hash; Back/Forward move between routes.
  useEffect(() => {
    writeHistory(routeRef.current, true);
    const onPop = () => {
      if (routeRef.current === 'practice' && leaveGuard.current) {
        // Back during a session: stay (put the entry back) and ask in-page.
        writeHistory('practice', false);
        leaveGuard.current();
        return;
      }
      let target = null;
      try {
        target = routeFromHash(window.location.hash);
      } catch {
        /* no location */
      }
      let r = landingRoute(target, { onboarded: isOnboarded(), hasSession: Boolean(sessionRef.current) });
      if (needsConsent(r) && !hasConsent()) {
        afterConsent.current = r;
        r = 'consent';
      }
      routeRef.current = r;
      setRoute(r);
      if (r !== target) writeHistory(r, true);
      window.scrollTo?.(0, 0);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const start = useCallback(async () => {
    if (!hasConsent()) return go('practice'); // opens the consent step first
    const mic = await ensureMic();
    if (mic) go('practice');
  }, [ensureMic, go]);

  const loadSample = useCallback(async () => {
    await loadSampleFamily();
    await reloadWords();
  }, [reloadWords]);

  const finishOnboarding = useCallback(
    (next = 'home') => {
      markOnboarded();
      refreshProfile();
      if (hasConsent()) askPersistentStorage();
      go(next);
    },
    [go, refreshProfile],
  );

  // The parent agreed on the consent step: carry on to what they asked for.
  const consented = useCallback(async () => {
    refreshProfile();
    askPersistentStorage(); // once: keep the recordings when the phone is low on space
    const next = afterConsent.current || 'home';
    afterConsent.current = 'home';
    if (next === 'practice') {
      const mic = await ensureMic();
      go(mic ? 'practice' : 'home', { replace: true });
    } else {
      go(next, { replace: true });
    }
  }, [ensureMic, go, refreshProfile]);

  // The plain text helpers (speak.js, commands.js, ui-text.js) read the language from here;
  // set it before any screen renders.
  const lang = setAppLang(settings.lang);
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  const recorded = words.filter((w) => w.refs.length > 0);
  const screenName = route.split(':')[0];
  let screen;
  if (route === 'onboarding' || route === 'consent') {
    screen = (
      <Onboarding
        key={route}
        mode={route === 'consent' ? 'consent' : 'full'}
        settings={settings}
        child={profile.child}
        onProfile={refreshProfile}
        onLoadSample={loadSample}
        onLang={setLang}
        onFinish={finishOnboarding}
        onConsented={consented}
        onCancel={() => go('home', { replace: route === 'consent' })}
      />
    );
  } else if (route === 'home') {
    screen = (
      <Home
        words={words}
        recordedCount={recorded.length}
        family={family}
        settings={settings}
        child={profile.child}
        micError={micError}
        go={go}
        onStart={start}
        onLoadSample={loadSample}
        onLang={setLang}
        onShowSession={(s) => {
          setSession(s);
          sessionRef.current = s;
          go('summary');
        }}
      />
    );
  } else if (route === 'words' || route.startsWith('add:')) {
    screen = (
      <AddWord
        key={route}
        wordId={route.startsWith('add:') ? route.slice(4) : null}
        words={words}
        settings={settings}
        mic={micRef.current}
        ensureMic={ensureMic}
        onSaved={reloadWords}
        go={go}
      />
    );
  } else if (route === 'practice') {
    screen = (
      <Practice
        words={recorded}
        mic={micRef.current}
        ensureMic={ensureMic}
        settings={settings}
        registerLeave={registerLeave}
        onDone={async (s) => {
          leaveGuard.current = null;
          setSession(s);
          sessionRef.current = s;
          await reloadWords();
          go(s ? 'summary' : 'home', { replace: true, force: true });
        }}
      />
    );
  } else if (route === 'summary') {
    screen = (
      <Summary
        session={session}
        family={family}
        settings={settings}
        mic={micRef.current}
        ensureMic={ensureMic}
        onHome={() => go('home')}
      />
    );
  } else if (route === 'progress') {
    screen = <Progress go={go} settings={settings} family={family} words={words} />;
  } else if (route === 'settings') {
    screen = (
      <Settings
        settings={settings}
        onChange={updateSettings}
        family={family}
        onFamily={updateFamily}
        words={words}
        child={profile.child}
        consent={profile.consent}
        onProfile={refreshProfile}
        onCleared={reloadWords}
        go={go}
        onBack={() => go('home')}
      />
    );
  } else if (route === 'therapist') {
    screen = <Therapist onBack={() => go('home')} />;
  } else {
    screen = null;
    setTimeout(() => go('home'));
  }

  return (
    <LangContext.Provider value={lang}>
      <DesktopShell
        screen={screenName}
        lang={lang}
        onLang={setLang}
        hasWords={recorded.length > 0}
        childName={profile.child?.name}
        onTrySample={route === 'home' ? () => loadSample().catch(() => {}) : undefined}
        onStart={route === 'home' ? start : undefined}
      >
        <div className={`app route-${screenName}`}>{screen}</div>
      </DesktopShell>
    </LangContext.Provider>
  );
}
