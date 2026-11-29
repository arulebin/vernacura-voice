// PIN gate. The demo PIN hint shows only when the server says it still uses the demo PIN.
import { useEffect, useState } from 'react';

/** true only when GET /api/health answers { demoPin: true }; anything else (or no answer) is false. */
function useDemoPin() {
  const [demo, setDemo] = useState(false);
  useEffect(() => {
    let alive = true;
    fetch('/api/health', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (alive) setDemo(Boolean(data && data.demoPin === true));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  return demo;
}

export default function PinForm({ busy, error, onSubmit }) {
  const [value, setValue] = useState('');
  const demoPin = useDemoPin();
  const submit = (e) => {
    e.preventDefault();
    if (value && !busy) onSubmit(value);
  };
  return (
    <form className="th-card th-pin" onSubmit={submit}>
      <h2>Enter your PIN</h2>
      <p id="th-pin-note" className="th-muted">
        Session results are only shown to the family's therapist.
      </p>
      <label className="th-pin__label" htmlFor="th-pin-input">
        PIN
      </label>
      <input
        id="th-pin-input"
        className="th-pin__input"
        type="password"
        inputMode="numeric"
        pattern="[0-9]*"
        autoComplete="off"
        maxLength={12}
        value={value}
        onChange={(e) => setValue(e.target.value.replace(/\D/g, ''))}
        aria-invalid={error ? 'true' : 'false'}
        aria-describedby={demoPin ? 'th-pin-note th-pin-demo' : 'th-pin-note'}
        autoFocus
      />
      {error ? (
        <p className="th-alert th-alert--error" role="alert">
          {error}
        </p>
      ) : null}
      <button type="submit" className="th-btn th-btn--primary th-btn--wide" disabled={!value || busy}>
        {busy ? 'Checking…' : 'Open sessions'}
      </button>
      {demoPin ? (
        <p id="th-pin-demo" className="th-pin__note">
          Demo PIN: 1234
        </p>
      ) : null}
    </form>
  );
}
