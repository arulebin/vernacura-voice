// Settings: pitch check, English gloss, family code, clear data (confirmed in-page).

import { useState } from 'react';
import { clearAll } from '../store/db.js';
import { T, label } from '../data/ui-text.js';

function Toggle({ checked, onChange, title, detail, showEnglish }) {
  return (
    <label className="toggle">
      <span className="toggle-text">
        <strong>
          <T k={title} showEnglish={showEnglish} />
        </strong>
        <small>
          <T k={detail} showEnglish={showEnglish} />
        </small>
      </span>
      <input type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="toggle-ui" aria-hidden="true" />
    </label>
  );
}

export default function Settings({ settings, onChange, family, onFamily, onCleared, onBack }) {
  const [code, setCode] = useState(family);
  const [codeMsg, setCodeMsg] = useState(''); // a UI-text key
  const [confirming, setConfirming] = useState(false);
  const [cleared, setCleared] = useState(false);

  const saveCode = () => {
    if (onFamily(code.trim())) setCodeMsg('codeSaved');
    else setCodeMsg('codeInvalid');
  };

  const clear = async () => {
    await clearAll();
    await onCleared();
    setConfirming(false);
    setCleared(true);
  };

  const en = settings.showEnglish;

  return (
    <main className="screen settings">
      <header className="bar">
        <button className="btn btn-quiet" onClick={onBack}>
          <T k="backHome" showEnglish={en} />
        </button>
        <h1>
          <T k="settings" showEnglish={en} />
        </h1>
      </header>

      <section className="card">
        <Toggle
          checked={settings.pitchCheck}
          onChange={(v) => onChange({ pitchCheck: v })}
          title="pitchCheck"
          detail="pitchCheckDetail"
          showEnglish={en}
        />
        <Toggle
          checked={settings.showEnglish}
          onChange={(v) => onChange({ showEnglish: v })}
          title="showEnglish"
          detail="showEnglishDetail"
          showEnglish={en}
        />
      </section>

      <section className="card">
        <label className="field">
          <span>
            <T k="familyCode" showEnglish={en} />
          </span>
          <input
            inputMode="numeric"
            pattern="\d{6}"
            maxLength={6}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
          />
          <small>
            <T k="familyCodeDetail" showEnglish={en} />
          </small>
        </label>
        <button className="btn btn-secondary" onClick={saveCode} disabled={code === family}>
          <T k="saveCode" showEnglish={en} />
        </button>
        {codeMsg && (
          <p className="hint">
            <T k={codeMsg} showEnglish={en} />
          </p>
        )}
      </section>

      <section className="card danger-zone">
        <h2>
          <T k="clearData" showEnglish={en} />
        </h2>
        <p className="hint">
          <T k="clearDataHint" showEnglish={en} />
        </p>
        {!confirming ? (
          <button className="btn btn-quiet danger" onClick={() => setConfirming(true)}>
            <T k="clearAll" showEnglish={en} />
          </button>
        ) : (
          <div className="confirm" role="alertdialog" aria-label={label('confirmClear', en)}>
            <p>
              <strong>
                <T k="deleteEverything" showEnglish={en} />
              </strong>{' '}
              <T k="cannotUndo" showEnglish={en} />
            </p>
            <div className="row">
              <button className="btn btn-danger" onClick={clear}>
                <T k="yesDelete" showEnglish={en} />
              </button>
              <button className="btn btn-secondary" onClick={() => setConfirming(false)}>
                <T k="keepData" showEnglish={en} />
              </button>
            </div>
          </div>
        )}
        {cleared && (
          <p className="ok">
            <T k="cleared" showEnglish={en} />
          </p>
        )}
      </section>
    </main>
  );
}
