// Dataset model + pure transforms (type inference, cleaning, filtering,
// sorting, aggregation, statistics, comparison).
//
// Dataset: { id, name, source, createdAt, columns: [{ name, type }], rows: any[][] }
// Column types: 'number' | 'date' | 'boolean' | 'string'

const MISSING = new Set(['', 'na', 'n/a', 'nan', 'null', 'none', '-', '—', 'undefined', '?']);
export const isMissing = (v) => v === null || v === undefined || (typeof v === 'number' && !Number.isFinite(v)) || (typeof v === 'string' && MISSING.has(v.trim().toLowerCase()));

const NUM_RE = /^[-+]?(\d{1,3}(,\d{3})+|\d+)?(\.\d+)?([eE][-+]?\d+)?%?$/;
export function toNumber(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v !== 'string') return null;
  let s = v.trim().replace(/^[$€£¥]/, '').replace(/\s/g, '');
  if (!s || !NUM_RE.test(s)) return null;
  const pct = s.endsWith('%');
  s = s.replace(/,/g, '').replace('%', '');
  const n = Number(s);
  return Number.isFinite(n) ? (pct ? n / 100 : n) : null;
}
const DATE_RE = /^\d{4}-\d{1,2}(-\d{1,2})?([ T]\d{1,2}:\d{2}(:\d{2})?)?|^\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}$|^[A-Z][a-z]{2,8} \d{1,2},? \d{4}$/;
export function toDate(v) {
  if (v instanceof Date) return Number.isNaN(+v) ? null : v;
  if (typeof v !== 'string' || !DATE_RE.test(v.trim())) return null;
  const d = new Date(v.trim());
  return Number.isNaN(+d) ? null : d;
}

/** Infer a column type from a sample (≥ 85% of non-missing values must parse). */
export function inferType(values) {
  const sample = values.filter((v) => !isMissing(v)).slice(0, 500);
  if (!sample.length) return 'string';
  const ratio = (fn) => sample.filter(fn).length / sample.length;
  if (ratio((v) => typeof v === 'boolean' || /^(true|false|yes|no)$/i.test(String(v))) > 0.95) return 'boolean';
  // mostly-numeric columns with a few stray entries ("abc", "n/a") are numbers with invalid values, not text
  const typed = (fn) => { const r = ratio(fn); const bad = Math.round((1 - r) * sample.length); return r >= 0.85 || (r >= 0.6 && bad <= Math.max(1, sample.length * 0.1)); };
  if (typed((v) => toNumber(v) !== null)) return 'number';
  if (typed((v) => v instanceof Date || toDate(v) !== null)) return 'date';
  return 'string';
}

export function coerce(v, type) {
  if (isMissing(v)) return null;
  switch (type) {
    case 'number': return toNumber(v);
    case 'date': { const d = v instanceof Date ? v : toDate(String(v)); return d ? d.toISOString().slice(0, d.getUTCHours() || d.getUTCMinutes() ? 19 : 10) : null; }
    case 'boolean': return typeof v === 'boolean' ? v : /^(true|yes|1)$/i.test(String(v).trim());
    default: return typeof v === 'string' ? v.trim() : String(v);
  }
}

/** Build a typed dataset from a header row + raw rows. */
export function buildDataset({ name, source, header, rows }) {
  const cols = header.map((h, i) => String(h ?? '').trim() || `Column ${i + 1}`);
  // de-duplicate names
  const seen = {};
  const names = cols.map((c) => { seen[c] = (seen[c] || 0) + 1; return seen[c] > 1 ? `${c} (${seen[c]})` : c; });
  const clean = rows.filter((r) => Array.isArray(r) && r.some((v) => !isMissing(v)));
  const columns = names.map((n, i) => ({ name: n, type: inferType(clean.map((r) => r[i])) }));
  const invalid = {};
  const typed = clean.map((r) => columns.map((c, i) => {
    const raw = r[i];
    const v = coerce(raw, c.type);
    if (v === null && !isMissing(raw)) invalid[c.name] = (invalid[c.name] || 0) + 1;
    return v;
  }));
  return { id: `ds_${Math.random().toString(36).slice(2, 10)}`, name, source, createdAt: Date.now(), columns, rows: typed, invalid };
}

export const colIndex = (ds, name) => ds.columns.findIndex((c) => c.name === name);

// ---- column profile -----------------------------------------------------------
export function profile(ds) {
  return ds.columns.map((c, i) => {
    const vals = ds.rows.map((r) => r[i]);
    const present = vals.filter((v) => v !== null && v !== undefined);
    const out = { name: c.name, type: c.type, count: vals.length, missing: vals.length - present.length, invalid: ds.invalid?.[c.name] || 0, unique: new Set(present).size };
    if (c.type === 'number') Object.assign(out, describe(present));
    return out;
  });
}

export function describe(nums) {
  const a = nums.filter((v) => typeof v === 'number' && Number.isFinite(v)).sort((x, y) => x - y);
  const n = a.length;
  if (!n) return { n: 0 };
  const sum = a.reduce((s, v) => s + v, 0);
  const mean = sum / n;
  const q = (p) => { const i = (n - 1) * p, lo = Math.floor(i), hi = Math.ceil(i); return a[lo] + (a[hi] - a[lo]) * (i - lo); };
  const variance = n > 1 ? a.reduce((s, v) => s + (v - mean) ** 2, 0) / (n - 1) : 0;
  return { n, sum, mean, median: q(0.5), std: Math.sqrt(variance), min: a[0], max: a[n - 1], q1: q(0.25), q3: q(0.75) };
}

export function pearson(xs, ys) {
  const pairs = xs.map((x, i) => [x, ys[i]]).filter(([x, y]) => typeof x === 'number' && typeof y === 'number');
  const n = pairs.length;
  if (n < 3) return null;
  const mx = pairs.reduce((s, p) => s + p[0], 0) / n, my = pairs.reduce((s, p) => s + p[1], 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (const [x, y] of pairs) { sxy += (x - mx) * (y - my); sxx += (x - mx) ** 2; syy += (y - my) ** 2; }
  return sxx && syy ? sxy / Math.sqrt(sxx * syy) : null;
}

export function correlationMatrix(ds) {
  const numeric = ds.columns.map((c, i) => ({ ...c, i })).filter((c) => c.type === 'number');
  const cols = numeric.map((c) => ds.rows.map((r) => r[c.i]));
  return { names: numeric.map((c) => c.name), matrix: cols.map((a) => cols.map((b) => pearson(a, b))) };
}

/** Least-squares trend line for scatter plots. */
export function regression(points) {
  const n = points.length;
  if (n < 2) return null;
  const mx = points.reduce((s, p) => s + p[0], 0) / n, my = points.reduce((s, p) => s + p[1], 0) / n;
  let num = 0, den = 0;
  for (const [x, y] of points) { num += (x - mx) * (y - my); den += (x - mx) ** 2; }
  if (!den) return null;
  const slope = num / den;
  return { slope, intercept: my - slope * mx };
}

// ---- cleaning -------------------------------------------------------------------
/**
 * strategy: 'drop' (remove rows with missing in column), 'mean', 'median', 'zero',
 * 'mode', 'value' (custom), 'ffill' (carry previous value forward)
 */
export function fillMissing(ds, colName, strategy, value) {
  const i = colIndex(ds, colName);
  if (i < 0) return ds;
  const col = ds.columns[i];
  const vals = ds.rows.map((r) => r[i]).filter((v) => v !== null);
  let fill = null;
  if (strategy === 'mean' || strategy === 'median') { const d = describe(vals); fill = strategy === 'mean' ? d.mean : d.median; }
  if (strategy === 'zero') fill = col.type === 'number' ? 0 : '0';
  if (strategy === 'value') fill = coerce(value, col.type);
  if (strategy === 'mode') {
    const counts = new Map(); vals.forEach((v) => counts.set(v, (counts.get(v) || 0) + 1));
    fill = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  }
  let rows;
  if (strategy === 'drop') rows = ds.rows.filter((r) => r[i] !== null);
  else if (strategy === 'ffill') { let last = null; rows = ds.rows.map((r) => { if (r[i] === null) { const c = [...r]; c[i] = last; return c; } last = r[i]; return r; }); }
  else rows = ds.rows.map((r) => (r[i] === null ? Object.assign([...r], { [i]: typeof fill === 'number' ? +fill.toFixed(6) : fill }) : r));
  const invalid = { ...ds.invalid }; delete invalid[colName];
  return { ...ds, rows, invalid };
}

export function dropColumns(ds, names) {
  const keep = ds.columns.map((c, i) => [c, i]).filter(([c]) => !names.includes(c.name));
  return { ...ds, columns: keep.map(([c]) => c), rows: ds.rows.map((r) => keep.map(([, i]) => r[i])) };
}

export function setColumnType(ds, name, type) {
  const i = colIndex(ds, name);
  if (i < 0) return ds;
  const columns = ds.columns.map((c, k) => (k === i ? { ...c, type } : c));
  return { ...ds, columns, rows: ds.rows.map((r) => Object.assign([...r], { [i]: coerce(r[i], type) })) };
}

export function removeDuplicates(ds) {
  const seen = new Set();
  return { ...ds, rows: ds.rows.filter((r) => { const k = JSON.stringify(r); if (seen.has(k)) return false; seen.add(k); return true; }) };
}

// ---- filters & sorting ------------------------------------------------------------
export const OPS = {
  eq: { label: '=', test: (v, x) => String(v) === String(x) },
  neq: { label: '≠', test: (v, x) => String(v) !== String(x) },
  gt: { label: '>', test: (v, x) => cmp(v, x) > 0 },
  gte: { label: '≥', test: (v, x) => cmp(v, x) >= 0 },
  lt: { label: '<', test: (v, x) => cmp(v, x) < 0 },
  lte: { label: '≤', test: (v, x) => cmp(v, x) <= 0 },
  contains: { label: 'contains', test: (v, x) => String(v ?? '').toLowerCase().includes(String(x).toLowerCase()) },
  in: { label: 'is one of', test: (v, x) => (Array.isArray(x) ? x.map(String) : String(x).split(',').map((s) => s.trim())).includes(String(v)) },
  notnull: { label: 'is not empty', test: (v) => v !== null && v !== '' },
};
function cmp(a, b) {
  const na = toNumber(a), nb = toNumber(b);
  if (na !== null && nb !== null) return na - nb;
  return String(a ?? '').localeCompare(String(b ?? ''));
}

export function applyFilters(ds, filters = []) {
  const active = filters.filter((f) => f && f.col && OPS[f.op] && colIndex(ds, f.col) >= 0);
  if (!active.length) return ds.rows;
  const idx = active.map((f) => colIndex(ds, f.col));
  return ds.rows.filter((r) => active.every((f, k) => OPS[f.op].test(r[idx[k]], f.value)));
}

export function sortRows(rows, i, dir = 'asc') {
  const m = dir === 'desc' ? -1 : 1;
  return [...rows].sort((a, b) => {
    if (a[i] === null) return 1; if (b[i] === null) return -1;
    return m * (typeof a[i] === 'number' && typeof b[i] === 'number' ? a[i] - b[i] : String(a[i]).localeCompare(String(b[i]), undefined, { numeric: true }));
  });
}

// ---- aggregation -----------------------------------------------------------------------
export const AGGS = {
  sum: (a) => a.reduce((s, v) => s + v, 0),
  avg: (a) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : null),
  count: (a, raw) => raw.length,
  min: (a) => (a.length ? Math.min(...a) : null),
  max: (a) => (a.length ? Math.max(...a) : null),
  median: (a) => (a.length ? describe(a).median : null),
};
export const AGG_LABEL = { sum: 'Sum', avg: 'Average', count: 'Count', min: 'Min', max: 'Max', median: 'Median' };

/** Date bucketing for time axes. */
export function bucketDate(v, unit) {
  if (!v || !unit || unit === 'none') return v;
  const s = String(v);
  if (unit === 'year') return s.slice(0, 4);
  if (unit === 'month') return s.slice(0, 7);
  if (unit === 'day') return s.slice(0, 10);
  if (unit === 'quarter') { const m = +s.slice(5, 7); return `${s.slice(0, 4)}-Q${Math.ceil(m / 3)}`; }
  return v;
}

/**
 * Group rows by `x` (and optional `series`), aggregating each measure in `ys`.
 * Returns { categories: [...x], series: [{ name, data: [...] }] } in x order.
 */
export function aggregate(ds, rows, { x, ys = [], agg = 'sum', series, dateUnit, sort = 'x', limit = 0 }) {
  const xi = colIndex(ds, x);
  if (xi < 0) return { categories: [], series: [] };
  const si = series ? colIndex(ds, series) : -1;
  const yis = ys.map((y) => colIndex(ds, y)).filter((i) => i >= 0);
  const groups = new Map(); // xKey -> Map(seriesKey -> {vals:[[]...], raw})
  const seriesKeys = new Set();
  for (const r of rows) {
    let xv = r[xi];
    if (xv === null || xv === undefined) continue;
    if (ds.columns[xi].type === 'date') xv = bucketDate(xv, dateUnit);
    const sk = si >= 0 ? String(r[si] ?? '(empty)') : null;
    if (sk !== null) seriesKeys.add(sk);
    let g = groups.get(xv);
    if (!g) groups.set(xv, (g = new Map()));
    let cell = g.get(sk);
    if (!cell) g.set(sk, (cell = { vals: yis.map(() => []), n: 0 }));
    cell.n++;
    yis.forEach((yi, k) => { const v = r[yi]; if (typeof v === 'number') cell.vals[k].push(v); });
  }
  let categories = [...groups.keys()];
  const isNumX = ds.columns[xi].type === 'number', isDateX = ds.columns[xi].type === 'date';
  if (sort === 'x' || isDateX) categories.sort((a, b) => (isNumX ? a - b : String(a).localeCompare(String(b), undefined, { numeric: true })));

  const out = [];
  const measureCount = Math.max(1, yis.length);
  const calc = (cell, k) => {
    if (!cell) return null;
    if (agg === 'count' || !yis.length) return cell.n;
    const v = AGGS[agg](cell.vals[k], cell.vals[k]);
    return v === null ? null : +v.toFixed(4);
  };
  if (si >= 0) {
    // one measure split by series values
    const keys = [...seriesKeys].sort();
    for (const sk of keys) out.push({ name: sk, data: categories.map((c) => calc(groups.get(c).get(sk), 0)) });
  } else {
    for (let k = 0; k < measureCount; k++) out.push({ name: yis.length ? `${agg === 'count' ? 'Count' : AGG_LABEL[agg]} of ${ds.columns[yis[k]].name}` : 'Count', data: categories.map((c) => calc(groups.get(c).get(null), k)) });
  }
  if (sort === 'value-desc' || sort === 'value-asc') {
    const totals = categories.map((_, i) => out.reduce((s, se) => s + (se.data[i] || 0), 0));
    const order = categories.map((_, i) => i).sort((a, b) => (sort === 'value-desc' ? totals[b] - totals[a] : totals[a] - totals[b]));
    categories = order.map((i) => categories[i]);
    for (const se of out) se.data = order.map((i) => se.data[i]);
  }
  if (limit > 0 && categories.length > limit) {
    categories = categories.slice(0, limit);
    for (const se of out) se.data = se.data.slice(0, limit);
  }
  return { categories: categories.map(String), series: out };
}

/** Compare the same measure across two datasets (aligned on a shared key column). */
export function compareDatasets(a, b, { key, measure, agg = 'sum' }) {
  const ra = aggregate(a, a.rows, { x: key, ys: [measure], agg });
  const rb = aggregate(b, b.rows, { x: key, ys: [measure], agg });
  const keys = [...new Set([...ra.categories, ...rb.categories])].sort((x, y) => x.localeCompare(y, undefined, { numeric: true }));
  const va = new Map(ra.categories.map((c, i) => [c, ra.series[0]?.data[i] ?? null]));
  const vb = new Map(rb.categories.map((c, i) => [c, rb.series[0]?.data[i] ?? null]));
  const rows = keys.map((k) => {
    const x = va.get(k) ?? null, y = vb.get(k) ?? null;
    return { key: k, a: x, b: y, diff: x !== null && y !== null ? y - x : null, pct: x ? ((y - x) / Math.abs(x)) * 100 : null };
  });
  const sa = describe(rows.map((r) => r.a)), sb = describe(rows.map((r) => r.b));
  return { keys, rows, statsA: sa, statsB: sb, correlation: pearson(rows.map((r) => r.a), rows.map((r) => r.b)) };
}

export function toCSV(columns, rows) {
  const esc = (v) => { if (v === null || v === undefined) return ''; const s = String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return [columns.map(esc).join(','), ...rows.map((r) => r.map(esc).join(','))].join('\n');
}

export const fmt = (v, digits = 2) => {
  if (v === null || v === undefined || Number.isNaN(v)) return '–';
  if (typeof v !== 'number') return String(v);
  const a = Math.abs(v);
  if (a >= 1e9) return `${(v / 1e9).toFixed(1)}B`;
  if (a >= 1e6) return `${(v / 1e6).toFixed(1)}M`;
  if (a >= 1e4) return `${(v / 1e3).toFixed(1)}K`;
  return Number.isInteger(v) ? v.toLocaleString() : v.toLocaleString(undefined, { maximumFractionDigits: digits });
};
