// Settings: app language (தமிழ் | EN), pitch check, English gloss (Tamil mode only: English
// mode always shows the Tamil underneath), child's name, family code, recording consent,
// remove the sample words, clear data (confirmed in-page).

import { useEffect, useState } from 'react';
import { clearAll } from '../store/db.js';
import { deleteFamilyData } from '../api.js';
import { T, label } from '../data/ui-text.js';
import LangToggle from './LangToggle.jsx';
import { TX } from '../data/ui-text-parent.js';
import {
  sampleIdsInUse,
  removeSampleFamily,
  forgetSample,
  forgetChild,
  saveChild,
  withdrawConsent,
  NAME_MAX,
  unmarkOnboarded,
} from '../data/sample.js';
import { clearIntake } from '../data/intake.js';

function formatDate(iso, en) {
  try {
    return new Date(iso).toLocaleDateString(en ? 'en-IN' : 'ta-IN', { day: 'numeric', month: 'short', year: 'numeric' });
  } catch {
    return String(iso).slice(0, 10);
  }
}

function Toggle({ checked, onChange, title, detail, showEnglish, Text = T }) {
  return (
    <label className="toggle">
      <span className="toggle-text">
        <strong>
          <Text k={title} showEnglish={showEnglish} />
        </strong>
        <small>
          <Text k={detail} showEnglish={showEnglish} />
        </small>
      </span>
      <input type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="toggle-ui" aria-hidden="true" />
    </label>
  );
}

export default function Settings({
  settings,
  onChange,
  family,
  onFamily,
  words = [],
  child = null,
  consent = null,
  onProfile = () => {},
  onCleared,
  go,
  onBack,
}) {
  const [code, setCode] = useState(family);
  // The family code can change under us (a code collision on upload gives a new one).
  useEffect(() => setCode(family), [family]);
  const [serverDel, setServerDel] = useState(null); // null | 'deleting' | 'deleted' | 'failed'
  const [codeMsg, setCodeMsg] = useState(''); // a UI-text key
  const [confirming, setConfirming] = useState(false);
  const [cleared, setCleared] = useState(false);
  const [name, setName] = useState(child?.name || '');
  const [nameMsg, setNameMsg] = useState(false);
  const [sampleMsg, setSampleMsg] = useState(false);
  const [consentMsg, setConsentMsg] = useState(false);
  const [busy, setBusy] = useState(false);

  const saveCode = () => {
    if (onFamily(code.trim())) setCodeMsg('codeSaved');
    else setCodeMsg('codeInvalid');
  };

  const saveName = () => {
    const saved = saveChild({ name, ageYears: child?.ageYears });
    setName(saved?.name || '');
    onProfile();
    setNameMsg(true);
  };

  const sampleCount = sampleIdsInUse(words).length;
  const removeSample = async () => {
    setBusy(true);
    try {
      await removeSampleFamily(words);
      await onCleared();
      setSampleMsg(true);
    } finally {
      setBusy(false);
    }
  };

  // Withdrawing consent also deletes what the server holds for this family (sessions,
  // notes, clips, replies, word list), then the consent record on this phone.
  const deleteServerCopy = async () => {
    setServerDel('deleting');
    const ok = await deleteFamilyData(family).catch(() => false);
    setServerDel(ok ? 'deleted' : 'failed');
    return ok;
  };
  const withdraw = async () => {
    setBusy(true);
    try {
      await deleteServerCopy();
    } finally {
      withdrawConsent();
      onProfile();
      setConsentMsg(true);
      setBusy(false);
    }
  };

  // The setup questions again: forget the answers and show the first-run setup.
  const redoQuestions = () => {
    clearIntake();
    unmarkOnboarded();
    go?.('onboarding');
  };

  const clear = async () => {
    await clearAll();
    forgetSample();
    forgetChild();
    clearIntake();
    setName('');
    onProfile();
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

      <section className="card lang-card">
        <div className="toggle">
          <span className="toggle-text">
            <strong>
              <T k="appLang" showEnglish={en} />
            </strong>
            <small>
              <T k="appLangDetail" showEnglish={en} />
            </small>
          </span>
          <LangToggle lang={settings.lang} onChange={(l) => onChange({ lang: l })} />
        </div>
      </section>

      <section className="card">
        <Toggle
          checked={settings.pitchCheck}
          onChange={(v) => onChange({ pitchCheck: v })}
          title="pitchCheck"
          detail="pitchCheckDetail"
          showEnglish={en}
        />
        <Toggle
          checked={Boolean(settings.showNumbers)}
          onChange={(v) => onChange({ showNumbers: v })}
          title="showNumbers"
          detail="showNumbersDetail"
          showEnglish={en}
          Text={TX}
        />
        {settings.lang !== 'en' && (
          <Toggle
            checked={settings.showEnglish}
            onChange={(v) => onChange({ showEnglish: v })}
            title="showEnglish"
            detail="showEnglishDetail"
            showEnglish={en}
          />
        )}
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

      <section className="card">
        <label className="field">
          <span>
            <T k="childName" showEnglish={en} />
          </span>
          <input
            value={name}
            maxLength={NAME_MAX}
            autoComplete="off"
            onChange={(e) => {
              setName(e.target.value);
              setNameMsg(false);
            }}
          />
        </label>
        <button className="btn btn-secondary" onClick={saveName} disabled={name.trim() === (child?.name || '')}>
          <T k="saveName" showEnglish={en} />
        </button>
        {nameMsg && (
          <p className="ok" role="status">
            <T k="nameSaved" showEnglish={en} />
          </p>
        )}
      </section>

      <section className="card">
        <h2>
          <T k="consentTitle" showEnglish={en} />
        </h2>
        <p className="hint">
          {consent ? (
            <T
              k={consent.method === 'voice' ? 'consentGivenVoice' : 'consentGivenTap'}
              showEnglish={en}
              vars={{ date: formatDate(consent.at, en || settings.lang === 'en') }}
            />
          ) : (
            <T k="consentNone" showEnglish={en} />
          )}
        </p>
        {consent ? (
          <button className="btn btn-quiet danger" onClick={withdraw} disabled={busy}>
            <T k="withdrawConsent" showEnglish={en} />
          </button>
        ) : (
          go && (
            <button className="btn btn-secondary" onClick={() => go('consent')}>
              <T k="giveConsent" showEnglish={en} />
            </button>
          )
        )}
        {consentMsg && !consent && (
          <p className="ok" role="status">
            <T k="consentWithdrawn" showEnglish={en} />
          </p>
        )}
        {serverDel && (
          <p className={serverDel === 'failed' ? 'error' : serverDel === 'deleted' ? 'ok' : 'hint'} role="status">
            <TX
              k={serverDel === 'deleting' ? 'serverDeleting' : serverDel === 'deleted' ? 'serverDeleted' : 'serverDeleteFailed'}
              showEnglish={en}
            />
          </p>
        )}
        {serverDel === 'failed' && (
          <button className="btn btn-secondary" onClick={deleteServerCopy}>
            <TX k="retryDelete" showEnglish={en} />
          </button>
        )}
      </section>

      {(sampleCount > 0 || sampleMsg) && (
        <section className="card">
          <h2>
            <T k="sampleWords" showEnglish={en} />
          </h2>
          {sampleCount > 0 && (
            <>
              <p className="hint">
                <T k="sampleWordsHint" showEnglish={en} vars={{ n: sampleCount }} />
              </p>
              <button className="btn btn-quiet danger" onClick={removeSample} disabled={busy}>
                <T k="removeSample" showEnglish={en} />
              </button>
            </>
          )}
          {sampleMsg && (
            <p className="ok" role="status">
              <T k="sampleRemoved" showEnglish={en} />
            </p>
          )}
        </section>
      )}

      {go && (
        <section className="card">
          <h2>
            <TX k="redoTitle" showEnglish={en} />
          </h2>
          <p className="hint">
            <TX k="redoHint" showEnglish={en} />
          </p>
          <button className="btn btn-secondary" onClick={redoQuestions}>
            <TX k="redoQuestions" showEnglish={en} />
          </button>
        </section>
      )}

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
