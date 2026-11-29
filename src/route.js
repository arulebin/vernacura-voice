// Routes in the browser history. The app shell (App.jsx) routes by a state string; each
// route also gets a hash, so the phone's Back button moves within the app instead of
// leaving it, and a reload comes back to the same screen.
//   home → #/home   add:paal → #/add/paal   practice → #/practice
// Pure: no browser APIs, so it runs under node:test.

export const ROUTES = ['onboarding', 'consent', 'home', 'words', 'practice', 'summary', 'progress', 'settings', 'therapist'];

const WORD_ID = /^[a-z0-9_-]{1,40}$/;

/** The hash for a route string. Unknown routes map to #/home. */
export function hashFor(route) {
  const r = String(route || '');
  if (r.startsWith('add:') && WORD_ID.test(r.slice(4))) return `#/add/${r.slice(4)}`;
  return ROUTES.includes(r) ? `#/${r}` : '#/home';
}

/** The route string in a hash, or null when the hash names no route. */
export function routeFromHash(hash) {
  const h = String(hash || '').replace(/^#\/?/, '');
  if (!h) return null;
  const parts = h.split('/');
  if (parts[0] === 'add' && parts.length === 2 && WORD_ID.test(parts[1])) return `add:${parts[1]}`;
  return parts.length === 1 && ROUTES.includes(parts[0]) ? parts[0] : null;
}

/**
 * Where the app may land when it opens on a hash or the history moves to one.
 * Practice can't resume from history (it needs a tap to open the mic and its words are
 * chosen at the start), and a summary needs the session it summarises: both go home.
 * @param route what the hash names (or null)
 * @param ctx { onboarded, hasSession }
 */
export function landingRoute(route, { onboarded = true, hasSession = false } = {}) {
  if (!onboarded) return 'onboarding';
  if (!route || route === 'onboarding' || route === 'practice') return 'home';
  if (route === 'summary' && !hasSession) return 'home';
  return route;
}
