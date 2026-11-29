// "Practise next" for the parent (Progress card, Home hint). Pure: no browser APIs.

/**
 * What to do next, from what this phone knows.
 * @param progress wordProgress() rows ({ wordId, latestBest, sessions })
 * @param suggested the therapist's suggested word ids (in the therapist's order)
 * @param recordedIds ids of the words the parent has recorded (a Set or an array)
 * @param limit how many of each to return
 * @returns { toRecord: suggested ids not recorded yet, lowest: recorded, practised ids whose
 *            latest best is below "great" (75), lowest first }
 */
export function practiseNext({ progress = [], suggested = [], recordedIds = [], limit = 3 } = {}) {
  const recorded = recordedIds instanceof Set ? recordedIds : new Set(recordedIds || []);
  const ids = Array.isArray(suggested) ? suggested.filter((x) => typeof x === 'string') : [];
  const toRecord = [...new Set(ids)].filter((id) => !recorded.has(id)).slice(0, limit);
  const lowest = (Array.isArray(progress) ? progress : [])
    .filter((p) => p && recorded.has(p.wordId) && p.sessions > 0 && Number.isFinite(p.latestBest) && p.latestBest < 75)
    .sort((a, b) => a.latestBest - b.latestBest || (b.lastTs || 0) - (a.lastTs || 0))
    .slice(0, limit)
    .map((p) => p.wordId);
  return { toRecord, lowest };
}
