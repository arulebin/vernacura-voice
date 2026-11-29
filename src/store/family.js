// This phone's family credentials, kept in localStorage.
//
//   vernacura.family       the 6-digit family code the parent gives the therapist
//   vernacura.familyToken  a 128-bit random secret that proves this phone owns the code
//
// The server binds a family code to the first token that uploads under it; after that only
// that token can upload sessions, read the therapist's replies or delete the family's data.
// The token never leaves this phone except in the x-family-token header (and, for the reply
// audio element, which cannot send headers, the reply URL's query string).
// When storage is blocked the values live in memory for this page load only.

export const FAMILY_KEY = 'vernacura.family';
export const TOKEN_KEY = 'vernacura.familyToken';
export const FAMILY_CHANGED_EVENT = 'vernacura:family-changed';

const TOKEN_RE = /^[A-Za-z0-9_-]{22,128}$/;
const FAMILY_RE = /^\d{6}$/;

const memory = new Map();

function read(key) {
  try {
    const v = globalThis.localStorage?.getItem(key);
    if (v != null) return v;
  } catch {
    /* storage blocked */
  }
  return memory.get(key) ?? null;
}

function write(key, value) {
  memory.set(key, value);
  try {
    globalThis.localStorage?.setItem(key, value);
  } catch {
    /* storage blocked: the in-memory copy is used for this page load */
  }
}

function base64url(bytes) {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** A new 128-bit random token, base64url without padding (22 characters). */
export function newFamilyToken() {
  return base64url(crypto.getRandomValues(new Uint8Array(16)));
}

/** This phone's family token, created and saved on first use. */
export function getFamilyToken() {
  const saved = read(TOKEN_KEY);
  if (saved && TOKEN_RE.test(saved)) return saved;
  const token = newFamilyToken();
  write(TOKEN_KEY, token);
  return token;
}

/** A random 6-digit family code (leading zeros kept). */
export function newFamilyCode() {
  // 2^32 is not a multiple of 10^6; reject the top slice so every code is equally likely.
  const limit = Math.floor(0x1_0000_0000 / 1e6) * 1e6;
  let n;
  do n = crypto.getRandomValues(new Uint32Array(1))[0];
  while (n >= limit);
  return String(n % 1e6).padStart(6, '0');
}

/** The saved family code, or null when none is saved. */
export function getFamilyCode() {
  const code = read(FAMILY_KEY);
  return code && FAMILY_RE.test(code) ? code : null;
}

/**
 * Save a family code and tell the app (window event `vernacura:family-changed`,
 * detail: { family }) so screens showing the code can refresh.
 */
export function setFamilyCode(code) {
  if (!FAMILY_RE.test(code || '')) throw new Error('family code must be 6 digits');
  write(FAMILY_KEY, code);
  try {
    if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
      window.dispatchEvent(new CustomEvent(FAMILY_CHANGED_EVENT, { detail: { family: code } }));
    }
  } catch {
    /* no window (tests) */
  }
  return code;
}
