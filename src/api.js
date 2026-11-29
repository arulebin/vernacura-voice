// Parent-side calls to the server (SPEC.md C). Never throws to the UI: a network
// or server error returns null / [] / false so the home flow keeps working offline.

async function json(url, opts) {
  try {
    const res = await fetch(url, opts);
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

/** payload: { family, startedAt, endedAt, results, transcript, noteWav?, bestClips? } → { id } | null */
export async function postSession(payload) {
  return json('/api/sessions', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

/** → [{ sessionId, createdAt, heard }], unheard first; [] on error. */
export async function getReplies(family) {
  if (!family) return [];
  const rows = await json(`/api/replies?family=${encodeURIComponent(family)}`);
  return Array.isArray(rows) ? rows : [];
}

export function replyUrl(sessionId, family) {
  return `/api/replies/${encodeURIComponent(sessionId)}.wav?family=${encodeURIComponent(family)}`;
}

/** → true when the server recorded it. */
export async function markHeard(sessionId, family) {
  const r = await json(
    `/api/replies/${encodeURIComponent(sessionId)}/heard?family=${encodeURIComponent(family)}`,
    { method: 'POST' },
  );
  return !!r?.ok;
}
