// Dynamic time warping between two feature sequences. A child usually says a
// word slower or faster than the parent; DTW lines the two up frame by frame
// before measuring how different they sound.

const euclidean = (a, b) => {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += (a[i] - b[i]) ** 2;
  return Math.sqrt(sum);
};

/**
 * Returns { cost, steps, distance } where distance = total cost / path steps,
 * so long and short words are comparable. A Sakoe-Chiba band (as a fraction of
 * the longer sequence) stops absurd alignments and keeps it fast.
 */
export function dtw(a, b, { band = 0.4 } = {}) {
  const n = a.length;
  const m = b.length;
  if (n === 0 || m === 0) return { cost: Infinity, steps: 0, distance: Infinity };
  const width = Math.max(Math.abs(n - m) + 1, Math.ceil(Math.max(n, m) * band));
  const INF = Number.POSITIVE_INFINITY;
  let prev = new Float64Array(m + 1).fill(INF);
  let prevSteps = new Uint32Array(m + 1);
  let cur = new Float64Array(m + 1).fill(INF);
  let curSteps = new Uint32Array(m + 1);
  prev[0] = 0;
  for (let i = 1; i <= n; i++) {
    cur.fill(INF);
    const centre = Math.round((i * m) / n);
    const lo = Math.max(1, centre - width);
    const hi = Math.min(m, centre + width);
    for (let j = lo; j <= hi; j++) {
      const d = euclidean(a[i - 1], b[j - 1]);
      let best = prev[j - 1];
      let steps = prevSteps[j - 1];
      if (prev[j] < best) {
        best = prev[j];
        steps = prevSteps[j];
      }
      if (cur[j - 1] < best) {
        best = cur[j - 1];
        steps = curSteps[j - 1];
      }
      cur[j] = best + d;
      curSteps[j] = steps + 1;
    }
    [prev, cur] = [cur, prev];
    [prevSteps, curSteps] = [curSteps, prevSteps];
  }
  const cost = prev[m];
  const steps = prevSteps[m] || 1;
  return { cost, steps, distance: cost / steps };
}
