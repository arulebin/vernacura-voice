// Inline SVG charts sized to their container in pixels, so text stays readable.
import { useEffect, useRef, useState } from 'react';
import { BAND_COLOUR, bandOf, clamp, isMatchedExtra, isNum, isOverride, isSampleResult, truncate, wordInfo } from './lib.js';

export function useWidth(ref, fallback = 560) {
  const [width, setWidth] = useState(fallback);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const update = () => {
      const w = Math.round(el.clientWidth);
      if (w > 0) setWidth(Math.max(240, w));
    };
    update();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', update);
      return () => window.removeEventListener('resize', update);
    }
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return width;
}

/** Notes drawn under a bar, in reading order: [{ key, text, className }]. */
function rowNotes(r, session) {
  const notes = [];
  if (isSampleResult(r, session)) notes.push({ key: 'sample', text: '▨ sample voice (synthetic)', className: 'th-chart__note--sample' });
  if (isOverride(r)) notes.push({ key: 'override', text: '○ parent marked correct', className: '' });
  if (isMatchedExtra(r)) {
    notes.push({ key: 'matched', text: '◇ matched an earlier approved attempt', className: 'th-chart__note--matched' });
  }
  return notes;
}

export function ScoreChart({ results, session }) {
  const wrapRef = useRef(null);
  const W = useWidth(wrapRef);
  const labelW = clamp(Math.round(W * 0.3), 92, 170);
  const valueW = 40;
  const padR = 6;
  const plotX = labelW;
  const plotW = Math.max(60, W - labelW - valueW - padR);
  const axisH = 20;
  const barH = 16;
  const baseRow = 34;
  const noteExtra = 16;
  const x = (score) => plotX + (plotW * clamp(score, 0, 100)) / 100;

  let y = axisH;
  const rows = results.map((r) => {
    const top = y;
    const notes = rowNotes(r, session);
    y += baseRow + (notes.length ? noteExtra : 0);
    return { r, top, w: wordInfo(r), notes, sample: isSampleResult(r, session) };
  });
  const H = y + 4;
  const maxChars = Math.max(4, Math.floor((labelW - 10) / 8.5));

  const desc = rows
    .map(({ r, w, notes }) => {
      const flags = notes.map((n) => n.text.replace(/^\S+ /, '')).join(', ');
      return `${w.label}: ${isNum(r.best) ? Math.round(r.best) : 'no score'}${flags ? `, ${flags}` : ''}`;
    })
    .join('; ');

  return (
    <div ref={wrapRef} className="th-chart">
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Best score per word. ${desc}`}>
        <title>{`Best score per word. ${desc}`}</title>
        {[0, 25, 50, 75, 100].map((t) => (
          <g key={t}>
            <line
              x1={x(t)}
              x2={x(t)}
              y1={axisH - 4}
              y2={H - 4}
              className={t === 50 || t === 75 ? 'th-chart__threshold' : 'th-chart__grid'}
            />
            <text x={x(t)} y={12} textAnchor={t === 0 ? 'start' : t === 100 ? 'end' : 'middle'} className="th-chart__tick">
              {t}
            </text>
          </g>
        ))}
        {rows.map(({ r, top, w, notes, sample }, i) => {
          const cy = top + barH / 2 + 6;
          const barTop = top + 6;
          const score = isNum(r.best) ? clamp(r.best, 0, 100) : null;
          const colour = BAND_COLOUR[bandOf(score)];
          return (
            <g key={`${r.wordId}-${i}`} className={sample ? 'th-chart__row is-sample' : 'th-chart__row'}>
              <text x={0} y={cy + 4} className="th-chart__label">
                {w.emoji ? `${w.emoji} ` : ''}
                {truncate(w.label, maxChars)}
              </text>
              <rect x={plotX} y={barTop} width={plotW} height={barH} rx={4} className="th-chart__track" />
              {score != null && score > 0 ? (
                <rect
                  x={plotX}
                  y={barTop}
                  width={Math.max(3, x(score) - plotX)}
                  height={barH}
                  rx={4}
                  fill={colour}
                  stroke={sample ? colour : undefined}
                  className={sample ? 'th-chart__bar th-chart__bar--sample' : 'th-chart__bar'}
                />
              ) : null}
              {isOverride(r) ? <circle cx={x(100) - 8} cy={cy} r={6} className="th-chart__override" /> : null}
              {isMatchedExtra(r) && score != null ? <path d={diamond(x(score), cy, 7)} className="th-chart__matched" /> : null}
              {notes.length ? (
                <text x={plotX} y={barTop + barH + 13} className="th-chart__note">
                  {notes.map((n, j) => (
                    <tspan key={n.key} className={n.className || undefined}>
                      {j ? `  ·  ${n.text}` : n.text}
                    </tspan>
                  ))}
                </text>
              ) : null}
              <text x={W - padR} y={cy + 4} textAnchor="end" className="th-chart__value">
                {score == null ? '—' : Math.round(score)}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

/** SVG path of a diamond centred on (cx, cy) with half-diagonal r. */
export const diamond = (cx, cy, r) => `M${cx} ${cy - r}L${cx + r} ${cy}L${cx} ${cy + r}L${cx - r} ${cy}Z`;

export function ChartLegend({ ring = true, matched = false, sample = false }) {
  return (
    <ul className="th-legend" aria-label="Chart legend">
      <li>
        <span className="th-legend__sw th-legend__sw--high" /> 75 and above
      </li>
      <li>
        <span className="th-legend__sw th-legend__sw--mid" /> 50–74
      </li>
      <li>
        <span className="th-legend__sw th-legend__sw--low" /> below 50
      </li>
      {ring ? (
        <li>
          <span className="th-legend__ring" /> parent marked correct (not counted in best)
        </li>
      ) : null}
      {matched ? (
        <li>
          <span className="th-legend__diamond" /> matched an earlier approved attempt (not the parent recording)
        </li>
      ) : null}
      {sample ? (
        <li>
          <span className="th-legend__sw th-legend__sw--sample" /> sample voice (synthetic), not a real parent recording
        </li>
      ) : null}
    </ul>
  );
}
