// Parent-side calls to the server (SPEC.md C). Never throws to the UI: a network
// or server error returns null / [] / false so the home flow keeps working offline.
//
// Every family call carries this phone's family token (src/store/family.js) in the
// x-family-token header; the server binds a family code to the first token that uploads
// under it and refuses other tokens afterwards.
import { getFamilyToken, newFamilyCode, setFamilyCode } from './store/family.js';

const FAMILY_RE = /^\d{6}$/;

async function request(url, opts) {
  try {
    const res = await fetch(url, opts);
    let body = null;
    try {
      body = await res.json();
    } catch {
      /* not JSON */
    }
    return { status: res.status, ok: res.ok, body };
  } catch {
    return { status: 0, ok: false, body: null };
  }
}

async function json(url, opts) {
  const r = await request(url, opts);
  return r.ok ? r.body : null;
}

const tokenHeader = () => ({ 'x-family-token': getFamilyToken() });

// The server refuses WAVs under 0.2 s of audio, but the scorer accepts a word with 0.15 s of
// speech and the best clip is the trimmed attempt. Pad such a clip (16-bit PCM in the 44-byte
// layout src/audio/wav.js writes) with trailing silence to 0.2 s so the whole upload is not
// refused. Anything else, including an empty clip, is sent unchanged.
const MIN_WAV_SECONDS = 0.2;
export function padShortWav(b64) {
  try {
    const bin = atob(b64);
    const u16 = (o) => bin.charCodeAt(o) | (bin.charCodeAt(o + 1) << 8);
    const u32 = (o) => (u16(o) | (u16(o + 2) << 16)) >>> 0;
    if (bin.length < 44 || bin.slice(0, 4) !== 'RIFF' || bin.slice(8, 16) !== 'WAVEfmt ' || bin.slice(36, 40) !== 'data') return b64;
    const rate = u32(24);
    const align = u16(32);
    const size = u32(40);
    if (u16(20) !== 1 || u16(34) !== 16 || !rate || !align || size === 0 || size !== bin.length - 44) return b64;
    const need = Math.ceil(rate * MIN_WAV_SECONDS) * align;
    if (size >= need) return b64;
    const le32 = (n) => String.fromCharCode(n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255);
    return btoa('RIFF' + le32(36 + need) + bin.slice(8, 40) + le32(need) + bin.slice(44) + '\0'.repeat(need - size));
  } catch {
    return b64;
  }
}

function padPayload(payload) {
  if (!payload || typeof payload !== 'object') return payload;
  const out = { ...payload };
  if (typeof out.noteWav === 'string' && out.noteWav) out.noteWav = padShortWav(out.noteWav);
  if (out.bestClips && typeof out.bestClips === 'object') {
    out.bestClips = Object.fromEntries(
      Object.entries(out.bestClips).map(([k, v]) => [k, typeof v === 'string' && v ? padShortWav(v) : v]),
    );
  }
  return out;
}

/**
 * payload: { family, startedAt, endedAt, results, transcript, noteWav?, bestClips? } → { id } | null.
 *
 * If the family code already belongs to another phone (409 family-taken), a new random code
 * is saved to localStorage 'vernacura.family' (and the `vernacura:family-changed` window event
 * fires), and the upload is retried once under it; the result then also carries { family }.
 */
export async function postSession(input) {
  const payload = padPayload(input);
  const send = (body) =>
    request('/api/sessions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...tokenHeader() },
      body: JSON.stringify(body),
    });
  let r = await send(payload);
  if (r.status === 409 && r.body?.error === 'family-taken') {
    let family;
    try {
      family = setFamilyCode(newFamilyCode());
    } catch {
      return null;
    }
    r = await send({ ...payload, family });
    return r.ok && r.body?.id ? { ...r.body, family } : null;
  }
  return r.ok ? r.body : null;
}

/** → [{ sessionId, createdAt, heard }], unheard first; [] on error. */
export async function getReplies(family) {
  if (!family) return [];
  const rows = await json(`/api/replies?family=${encodeURIComponent(family)}`, { headers: tokenHeader() });
  return Array.isArray(rows) ? rows : [];
}

/**
 * URL of a reply's audio. An <audio> element cannot send headers, so the token rides in the
 * query string here (same origin, Referrer-Policy no-referrer, redacted in the server log).
 */
export function replyUrl(sessionId, family) {
  return (
    `/api/replies/${encodeURIComponent(sessionId)}.wav?family=${encodeURIComponent(family)}` +
    `&token=${encodeURIComponent(getFamilyToken())}`
  );
}

/** → true when the server recorded it. */
export async function markHeard(sessionId, family) {
  const r = await json(
    `/api/replies/${encodeURIComponent(sessionId)}/heard?family=${encodeURIComponent(family)}`,
    { method: 'POST', headers: tokenHeader() },
  );
  return !!r?.ok;
}

/**
 * Consent withdrawal: deletes this family's sessions, notes, clips, replies, word list and
 * code binding from the server. → true when the server holds nothing for the family any more
 * (also when it never held anything); false on a network error or a refused token.
 */
export async function deleteFamilyData(family) {
  if (typeof family !== 'string' || !FAMILY_RE.test(family)) return false;
  const r = await json(`/api/families/${encodeURIComponent(family)}`, { method: 'DELETE', headers: tokenHeader() });
  return !!r?.ok;
}

/**
 * The therapist's suggested word ids for a family → string[] ([] when none is set),
 * or null when the family code is invalid or the server can't be reached. Never throws.
 */
export async function getWordList(family) {
  if (typeof family !== 'string' || !FAMILY_RE.test(family)) return null;
  const r = await json(`/api/families/${encodeURIComponent(family)}/words`, { headers: tokenHeader() });
  if (!r || !Array.isArray(r.words)) return null;
  return r.words.filter((id) => typeof id === 'string');
}

/** Therapist only: replaces a family's suggested word ids. → true when the server saved it. */
export async function setWordList(family, ids, pin) {
  if (typeof family !== 'string' || !FAMILY_RE.test(family) || !Array.isArray(ids)) return false;
  const r = await json(`/api/families/${encodeURIComponent(family)}/words`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json', 'x-therapist-pin': String(pin ?? '') },
    body: JSON.stringify({ words: ids }),
  });
  return Array.isArray(r?.words);
}

/** → true when the server runs with the demo therapist PIN (1234), so the screen may show it. */
export async function isDemoPin() {
  const r = await json('/api/health');
  return r?.demoPin === true;
}
