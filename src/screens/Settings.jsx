// Settings: pitch check, English gloss, family code, clear data (confirmed in-page).

import { useState } from 'react';
import { clearAll } from '../store/db.js';

function Toggle({ checked, onChange, title, detail }) {
  return (
    <label className="toggle">
      <span className="toggle-text">
        <strong>{title}</strong>
        <small>{detail}</small>
      </span>
      <input type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="toggle-ui" aria-hidden="true" />
    </label>
  );
}

export default function Settings({ settings, onChange, family, onFamily, onCleared, onBack }) {
  const [code, setCode] = useState(family);
  const [codeMsg, setCodeMsg] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [cleared, setCleared] = useState(false);

  const saveCode = () => {
    if (onFamily(code.trim())) setCodeMsg('Family code saved.');
    else setCodeMsg('The code must be exactly 6 digits.');
  };

  const clear = async () => {
    await clearAll();
    await onCleared();
    setConfirming(false);
    setCleared(true);
  };

  return (
    <main className="screen settings">
      <header className="bar">
        <button className="btn btn-quiet" onClick={onBack}>
          ← Home
        </button>
        <h1>Settings</h1>
      </header>

      <section className="card">
        <Toggle
          checked={settings.pitchCheck}
          onChange={(v) => onChange({ pitchCheck: v })}
          title="Parent voice check"
          detail="Notices when a grown-up talks over the child and listens again. Turn off if it gets the child wrong."
        />
        <Toggle
          checked={settings.showEnglish}
          onChange={(v) => onChange({ showEnglish: v })}
          title="Show English"
          detail="English meaning under each Tamil line."
        />
      </section>

      <section className="card">
        <label className="field">
          <span>Family code</span>
          <input
            inputMode="numeric"
            pattern="\d{6}"
            maxLength={6}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
          />
          <small>Your therapist sees your sessions under this code. Change it only to match another phone.</small>
        </label>
        <button className="btn btn-secondary" onClick={saveCode} disabled={code === family}>
          Save code
        </button>
        {codeMsg && <p className="hint">{codeMsg}</p>}
      </section>

      <section className="card danger-zone">
        <h2>Clear data</h2>
        <p className="hint">Deletes all recorded words, scores and stickers on this phone. Sessions already sent stay with the therapist.</p>
        {!confirming ? (
          <button className="btn btn-quiet danger" onClick={() => setConfirming(true)}>
            Clear all data…
          </button>
        ) : (
          <div className="confirm" role="alertdialog" aria-label="Confirm clearing data">
            <p>
              <strong>Delete everything on this phone?</strong> This cannot be undone.
            </p>
            <div className="row">
              <button className="btn btn-danger" onClick={clear}>
                Yes, delete
              </button>
              <button className="btn btn-secondary" onClick={() => setConfirming(false)}>
                Keep my data
              </button>
            </div>
          </div>
        )}
        {cleared && <p className="ok">All data cleared.</p>}
      </section>
    </main>
  );
}
