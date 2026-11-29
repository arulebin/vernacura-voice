// PIN gate.
import { useState } from 'react';

export default function PinForm({ busy, error, onSubmit }) {
  const [value, setValue] = useState('');
  const submit = (e) => {
    e.preventDefault();
    if (value && !busy) onSubmit(value);
  };
  return (
    <form className="th-card th-pin" onSubmit={submit}>
      <h2>Enter your PIN</h2>
      <p className="th-muted">Session results are only shown to the family's therapist.</p>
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
        aria-describedby="th-pin-note"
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
      <p id="th-pin-note" className="th-pin__note">
        Demo PIN: 1234 (if THERAPIST_PIN is not set)
      </p>
    </form>
  );
}
