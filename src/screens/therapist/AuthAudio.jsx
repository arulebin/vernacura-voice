// Audio behind the PIN header: fetch -> blob URL -> <audio controls>.
import { useEffect, useState } from 'react';
import { apiFetch, AuthError, networkMessage } from './lib.js';

export default function AuthAudio({ src, pin, label, onAuthFail }) {
  const [state, setState] = useState({ status: 'loading', url: '', error: '' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    let objectUrl = '';
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    setState({ status: 'loading', url: '', error: '' });
    (async () => {
      try {
        const res = await apiFetch(src, pin, ctrl ? { signal: ctrl.signal } : {});
        const blob = await res.blob();
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob.type ? blob : new Blob([blob], { type: 'audio/wav' }));
        setState({ status: 'ready', url: objectUrl, error: '' });
      } catch (err) {
        if (cancelled || (err && err.name === 'AbortError')) return;
        if (err instanceof AuthError) {
          if (onAuthFail) onAuthFail();
          return;
        }
        setState({
          status: 'error',
          url: '',
          error: err && err.code === 404 ? 'Audio not found on the server.' : networkMessage(err),
        });
      }
    })();
    return () => {
      cancelled = true;
      if (ctrl) ctrl.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
    // onAuthFail is stable (useCallback in the root); leaving it out avoids refetching.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src, pin, attempt]);

  if (state.status === 'loading') return <p className="th-muted th-audio-status">Loading audio…</p>;
  if (state.status === 'error') {
    return (
      <p className="th-alert th-alert--error th-audio-status" role="alert">
        {state.error}{' '}
        <button type="button" className="th-link" onClick={() => setAttempt((n) => n + 1)}>
          Try again
        </button>
      </p>
    );
  }
  return <audio className="th-audio" controls preload="metadata" src={state.url} aria-label={label} />;
}
