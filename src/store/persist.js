// Asks the browser once to keep this site's storage (the parent's recordings and the
// practice history) instead of clearing it when the phone runs low on space.
// Called after consent and after the first saved recording; a refusal is fine.

const ASKED_KEY = 'vernacura.persistAsked';

/** → true/false from navigator.storage.persist(), or null when not asked (done before, unsupported). Never throws. */
export async function askPersistentStorage({ storage = safeStorage(), nav = globalThis.navigator } = {}) {
  try {
    if (storage?.getItem(ASKED_KEY) === '1') return null;
    storage?.setItem(ASKED_KEY, '1');
  } catch {
    /* storage blocked: ask anyway, once per page load at most */
  }
  try {
    if (typeof nav?.storage?.persist !== 'function') return null;
    return Boolean(await nav.storage.persist());
  } catch {
    return null;
  }
}

function safeStorage() {
  try {
    return globalThis.localStorage || null;
  } catch {
    return null;
  }
}
