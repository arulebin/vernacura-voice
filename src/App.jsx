// App shell: routes by a state string (no router library), owns settings, the
// family code, the open microphone and the word list.
// Routes: home | words | add:<wordId> | practice | summary | settings | therapist

import { useCallback, useEffect, useRef, useState } from 'react';
import Home from './screens/Home.jsx';
import AddWord from './screens/AddWord.jsx';
import Practice from './screens/Practice.jsx';
import Summary from './screens/Summary.jsx';
import Settings from './screens/Settings.jsx';
import Therapist from './screens/Therapist.jsx';
import { Mic } from './audio/recorder.js';
import { playPcm } from './audio/player.js';
import { WORDS } from './data/words.js';
import { getWords } from './store/db.js';

const SETTINGS_KEY = 'vernacura.settings';
const FAMILY_KEY = 'vernacura.family';
const DEFAULT_SETTINGS = { pitchCheck: true, showEnglish: true };

function loadSettings() {
  try {
    return { ...DEFAULT_SETTINGS, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

const usesMic = (route) => route === 'practice' || route === 'summary' || route === 'words' || route.startsWith('add:');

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

export default function App() {
  const [route, setRoute] = useState('home');
  const [settings, setSettings] = useState(loadSettings);
  const [family, setFamily] = useState(loadFamily);
  const [words, setWords] = useState(() => WORDS.map((w) => ({ ...w, label: w.ta, refs: [] })));
  const [session, setSession] = useState(null);
  const [micError, setMicError] = useState('');
  const micRef = useRef(null);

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
        return { ...w, label: s?.label || w.ta, refs: s?.refs || [] };
      }),
    );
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

  const go = useCallback((r) => {
    setRoute(r);
    window.scrollTo?.(0, 0);
  }, []);

  const recorded = words.filter((w) => w.refs.length > 0);
  let screen;
  if (route === 'home') {
    screen = (
      <Home
        words={words}
        recordedCount={recorded.length}
        family={family}
        settings={settings}
        micError={micError}
        go={go}
        onStart={async () => {
          const mic = await ensureMic();
          if (mic) go('practice');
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
        onDone={async (s) => {
          setSession(s);
          await reloadWords();
          go(s ? 'summary' : 'home');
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
  } else if (route === 'settings') {
    screen = (
      <Settings
        settings={settings}
        onChange={updateSettings}
        family={family}
        onFamily={updateFamily}
        onCleared={reloadWords}
        onBack={() => go('home')}
      />
    );
  } else if (route === 'therapist') {
    screen = <Therapist onBack={() => go('home')} />;
  } else {
    screen = null;
    setTimeout(() => go('home'));
  }

  return <div className={`app route-${route.split(':')[0]}`}>{screen}</div>;
}
