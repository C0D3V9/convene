import { useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, ClipboardPaste, Database, FileUp, Sparkles, Trash2, Wand2, X } from 'lucide-react';
import * as echarts from 'echarts';
import { parseFile, parseCSV, parseJSON, excelSheets } from '../../data/parse.js';
import { SAMPLES } from '../../data/samples.js';
import { applyFilters, compareDatasets, correlationMatrix, dropColumns, fillMissing, fmt, OPS, profile, removeDuplicates, setColumnType, sortRows, colIndex } from '../../data/transform.js';
import { PALETTE, DIVERGING } from '../../data/charts.js';
import { Modal } from '../ui.jsx';
import { useToast } from '../../lib/toast.jsx';
import { useEffect } from 'react';

// ---------------------------------------------------------------------------- Import
export function ImportModal({ onClose, onImported }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState(false);
  const [paste, setPaste] = useState('');
  const [sheets, setSheets] = useState(null); // { file, names }
  const inputRef = useRef(null);

  async function handleFile(file, sheet) {
    if (!file) return;
    setBusy(true);
    try {
      if (!sheet && /\.(xlsx|xls|xlsm|ods)$/i.test(file.name)) {
        const names = await excelSheets(file);
        if (names.length > 1) { setSheets({ file, names }); setBusy(false); return; }
      }
      const ds = await parseFile(file, { sheet });
      onImported(ds);
    } catch (e) { toast.error(e.message); } finally { setBusy(false); }
  }

  async function handlePaste() {
    const text = paste.trim();
    if (!text) return;
    setBusy(true);
    try {
      const ds = text.startsWith('[') || text.startsWith('{') ? parseJSON(text, 'Pasted data', 'clipboard') : await parseCSV(text, 'Pasted data', 'clipboard');
      onImported(ds);
    } catch (e) { toast.error(e.message); } finally { setBusy(false); }
  }

  return (
    <Modal title="Add data" onClose={onClose} width={680}>
      {sheets ? (
        <div className="stack">
          <p className="muted">“{sheets.file.name}” has several sheets. Which one?</p>
          <div className="row" style={{ flexWrap: 'wrap' }}>{sheets.names.map((n) => <button key={n} className="btn btn-outline btn-sm" onClick={() => handleFile(sheets.file, n)}>{n}</button>)}</div>
        </div>
      ) : (
        <>
          <div
            className={`dropzone ${drag ? 'drag' : ''}`}
            onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
            onDrop={(e) => { e.preventDefault(); setDrag(false); handleFile(e.dataTransfer.files[0]); }}
            onClick={() => inputRef.current?.click()} role="button" tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && inputRef.current?.click()}
          >
            {busy ? <div className="spinner spinner-lg" /> : <FileUp size={30} />}
            <b>Drop a file here or click to browse</b>
            <span className="faint">CSV, TSV, Excel (.xlsx, .xls) or JSON · up to 50 MB</span>
            <input ref={inputRef} type="file" hidden accept=".csv,.tsv,.txt,.xlsx,.xls,.xlsm,.ods,.json,.geojson" onChange={(e) => { handleFile(e.target.files[0]); e.target.value = ''; }} />
          </div>
          <details className="paste-box">
            <summary><ClipboardPaste size={15} /> Paste CSV or JSON</summary>
            <textarea className="input mono" rows={5} value={paste} onChange={(e) => setPaste(e.target.value)} placeholder={'Region,Revenue\nNorth,1200\nSouth,950'} />
            <button className="btn btn-sm btn-accent" onClick={handlePaste} disabled={!paste.trim() || busy}>Import pasted data</button>
          </details>
          <div>
            <div className="label" style={{ marginBottom: 8 }}>Or start from a sample</div>
            <div className="sample-grid">
              {SAMPLES.map((s) => (
                <button key={s.id} className="sample" onClick={() => onImported(s.make())}>
                  <Database size={18} /><div><b>{s.name}</b><span className="faint">{s.desc}</span></div>
                </button>
              ))}
            </div>
          </div>
        </>
      )}
    </Modal>
  );
}

// ---------------------------------------------------------------------------- Preview & clean
export function DatasetModal({ ds, onClose, onSave, onCreateChart }) {
  const [work, setWork] = useState(ds);
  const [tab, setTab] = useState('preview');
  const [sort, setSort] = useState(null);
  const [filters, setFilters] = useState([]);
  const [selected, setSelected] = useState(() => new Set(ds.columns.slice(0, 2).map((c) => c.name)));
  const [page, setPage] = useState(0);
  const prof = useMemo(() => profile(work), [work]);
  const dirty = work !== ds;

  const view = useMemo(() => {
    let rows = applyFilters(work, filters);
    if (sort) rows = sortRows(rows, colIndex(work, sort.col), sort.dir);
    return rows;
  }, [work, filters, sort]);
  const PAGE = 100;
  const totalMissing = prof.reduce((s, p) => s + p.missing, 0);
  const totalInvalid = prof.reduce((s, p) => s + p.invalid, 0);

  function autoClean() {
    let d = removeDuplicates(work);
    for (const p of profile(d)) {
      if (!p.missing) continue;
      d = fillMissing(d, p.name, p.type === 'number' ? 'median' : p.type === 'date' ? 'drop' : 'mode');
    }
    setWork(d);
  }

  const toggleSort = (col) => setSort((s) => (!s || s.col !== col ? { col, dir: 'asc' } : s.dir === 'asc' ? { col, dir: 'desc' } : null));

  return (
    <Modal title={work.name} onClose={onClose} width={1100}>
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <div className="seg" role="tablist">
          {[['preview', 'Preview'], ['clean', `Clean${totalMissing + totalInvalid ? ` (${totalMissing + totalInvalid})` : ''}`], ['stats', 'Statistics']].map(([id, label]) => (
            <button key={id} role="tab" aria-pressed={tab === id} onClick={() => setTab(id)}>{label}</button>
          ))}
        </div>
        <span className="faint">{work.rows.length.toLocaleString()} rows · {work.columns.length} columns · from {work.source}</span>
        <div className="spacer" />
        {dirty && <button className="btn btn-sm btn-ghost" onClick={() => setWork(ds)}>Discard changes</button>}
        <button className="btn btn-sm btn-accent" disabled={!dirty} onClick={() => onSave(work)}>Save changes</button>
      </div>

      {tab === 'preview' && (
        <>
          <div className="filter-row">
            {filters.map((f, i) => (
              <div className="filter-chip" key={i}>
                <select value={f.col} onChange={(e) => setFilters(filters.map((x, k) => (k === i ? { ...x, col: e.target.value } : x)))}>{work.columns.map((c) => <option key={c.name}>{c.name}</option>)}</select>
                <select value={f.op} onChange={(e) => setFilters(filters.map((x, k) => (k === i ? { ...x, op: e.target.value } : x)))}>{Object.entries(OPS).map(([k, o]) => <option key={k} value={k}>{o.label}</option>)}</select>
                {f.op !== 'notnull' && <input value={f.value} onChange={(e) => setFilters(filters.map((x, k) => (k === i ? { ...x, value: e.target.value } : x)))} placeholder="value" />}
                <button className="icon-btn icon-btn-sm" onClick={() => setFilters(filters.filter((_, k) => k !== i))} aria-label="Remove filter"><X size={13} /></button>
              </div>
            ))}
            <button className="btn btn-sm btn-ghost" onClick={() => setFilters([...filters, { col: work.columns[0].name, op: 'contains', value: '' }])}>+ Filter</button>
            {filters.length > 0 && <span className="faint">{view.length.toLocaleString()} matching rows</span>}
            <div className="spacer" />
            <span className="faint" style={{ fontSize: 12.5 }}>{selected.size} column{selected.size === 1 ? '' : 's'} selected</span>
            <button className="btn btn-sm btn-primary" disabled={!selected.size} onClick={() => onCreateChart(work, [...selected], filters)}><Sparkles size={14} /> Chart selected columns</button>
          </div>
          <div className="data-table-wrap">
            <table className="data-table">
              <thead><tr>
                {work.columns.map((c) => (
                  <th key={c.name} className={selected.has(c.name) ? 'sel' : ''}>
                    <label className="th-check"><input type="checkbox" checked={selected.has(c.name)} onChange={() => setSelected((s) => { const n = new Set(s); n.has(c.name) ? n.delete(c.name) : n.add(c.name); return n; })} /></label>
                    <button className="th-btn" onClick={() => toggleSort(c.name)} title="Sort">
                      <span>{c.name}</span>{sort?.col === c.name ? (sort.dir === 'asc' ? <ArrowUp size={13} /> : <ArrowDown size={13} />) : <ArrowUpDown size={13} className="faint" />}
                    </button>
                    <span className={`type-tag t-${c.type}`}>{c.type}</span>
                  </th>
                ))}
              </tr></thead>
              <tbody>
                {view.slice(page * PAGE, page * PAGE + PAGE).map((r, i) => (
                  <tr key={i}>{r.map((v, j) => <td key={j} className={`${typeof v === 'number' ? 'num' : ''} ${v === null ? 'missing' : ''}`}>{v === null ? 'missing' : typeof v === 'number' ? v.toLocaleString(undefined, { maximumFractionDigits: 4 }) : String(v)}</td>)}</tr>
                ))}
              </tbody>
            </table>
          </div>
          {view.length > PAGE && (
            <div className="row" style={{ justifyContent: 'center' }}>
              <button className="btn btn-sm btn-ghost" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</button>
              <span className="faint">Rows {page * PAGE + 1}–{Math.min(view.length, (page + 1) * PAGE)} of {view.length.toLocaleString()}</span>
              <button className="btn btn-sm btn-ghost" disabled={(page + 1) * PAGE >= view.length} onClick={() => setPage(page + 1)}>Next</button>
            </div>
          )}
        </>
      )}

      {tab === 'clean' && (
        <div className="stack">
          <div className="row" style={{ flexWrap: 'wrap' }}>
            <button className="btn btn-sm btn-primary" onClick={autoClean}><Wand2 size={14} /> Auto-clean (dedupe, fill numbers with median, text with most common)</button>
            <button className="btn btn-sm btn-outline" onClick={() => setWork(removeDuplicates(work))}>Remove duplicate rows</button>
          </div>
          <table className="clean-table">
            <thead><tr><th>Column</th><th>Type</th><th>Missing</th><th>Invalid</th><th>Unique</th><th>Fix missing values</th><th /></tr></thead>
            <tbody>
              {prof.map((p) => (
                <tr key={p.name}>
                  <td><b>{p.name}</b></td>
                  <td>
                    <select className="select select-sm" value={p.type} onChange={(e) => setWork(setColumnType(work, p.name, e.target.value))}>
                      {['number', 'string', 'date', 'boolean'].map((t) => <option key={t}>{t}</option>)}
                    </select>
                  </td>
                  <td className={p.missing ? 'warn' : 'faint'}>{p.missing}</td>
                  <td className={p.invalid ? 'warn' : 'faint'} title="Values that could not be read as this column’s type (now treated as missing)">{p.invalid}</td>
                  <td className="faint">{p.unique}</td>
                  <td>
                    {p.missing > 0 ? (
                      <FixMissing type={p.type} onApply={(strategy, value) => setWork(fillMissing(work, p.name, strategy, value))} />
                    ) : <span className="chip chip-ok">Complete</span>}
                  </td>
                  <td><button className="icon-btn icon-btn-sm" title="Drop column" aria-label={`Drop column ${p.name}`} onClick={() => setWork(dropColumns(work, [p.name]))}><Trash2 size={14} /></button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'stats' && <StatsView ds={work} prof={prof} />}
    </Modal>
  );
}

function FixMissing({ type, onApply }) {
  const [strategy, setStrategy] = useState(type === 'number' ? 'median' : 'mode');
  const [value, setValue] = useState('');
  return (
    <div className="row" style={{ gap: 6 }}>
      <select className="select select-sm" value={strategy} onChange={(e) => setStrategy(e.target.value)}>
        <option value="drop">Remove rows</option>
        {type === 'number' && <><option value="mean">Fill with mean</option><option value="median">Fill with median</option><option value="zero">Fill with 0</option></>}
        <option value="mode">Fill with most common</option>
        <option value="ffill">Fill with previous value</option>
        <option value="value">Fill with…</option>
      </select>
      {strategy === 'value' && <input className="input input-sm" style={{ width: 90 }} value={value} onChange={(e) => setValue(e.target.value)} />}
      <button className="btn btn-sm btn-outline" onClick={() => onApply(strategy, value)}>Apply</button>
    </div>
  );
}

function StatsView({ ds, prof }) {
  const corr = useMemo(() => correlationMatrix(ds), [ds]);
  const ref = useRef(null);
  useEffect(() => {
    if (!ref.current || corr.names.length < 2) return;
    const inst = echarts.init(ref.current);
    const data = [];
    corr.matrix.forEach((row, i) => row.forEach((v, j) => data.push([j, i, v === null ? null : +v.toFixed(2)])));
    inst.setOption({
      backgroundColor: 'transparent',
      tooltip: { formatter: (p) => `${corr.names[p.data[1]]} × ${corr.names[p.data[0]]}<br/><b>r = ${p.data[2]}</b>`, backgroundColor: '#1f2531', borderColor: 'rgba(255,255,255,.12)', textStyle: { color: '#eef0f5' } },
      grid: { left: 8, right: 8, top: 8, bottom: 48, containLabel: true },
      xAxis: { type: 'category', data: corr.names, axisLabel: { color: '#9aa3b5', rotate: 25 }, axisTick: { show: false } },
      yAxis: { type: 'category', data: corr.names, axisLabel: { color: '#9aa3b5' }, axisTick: { show: false } },
      visualMap: { min: -1, max: 1, orient: 'horizontal', left: 'center', bottom: 0, itemHeight: 160, itemWidth: 10, inRange: { color: DIVERGING }, textStyle: { color: '#9aa3b5' } },
      series: [{ type: 'heatmap', data, label: { show: corr.names.length <= 7, color: '#fff', fontSize: 11 }, itemStyle: { borderColor: '#141821', borderWidth: 2, borderRadius: 3 } }],
    });
    const ro = new ResizeObserver(() => inst.resize()); ro.observe(ref.current);
    return () => { ro.disconnect(); inst.dispose(); };
  }, [corr]);

  const numeric = prof.filter((p) => p.type === 'number');
  return (
    <div className="stats-layout">
      <div className="data-table-wrap" style={{ maxHeight: 420 }}>
        <table className="data-table">
          <thead><tr><th>Column</th><th>Count</th><th>Mean</th><th>Median</th><th>Std dev</th><th>Min</th><th>Q1</th><th>Q3</th><th>Max</th></tr></thead>
          <tbody>{numeric.map((p) => <tr key={p.name}><td><b>{p.name}</b></td>{[p.n, p.mean, p.median, p.std, p.min, p.q1, p.q3, p.max].map((v, i) => <td key={i} className="num">{fmt(v)}</td>)}</tr>)}</tbody>
        </table>
        {!numeric.length && <p className="faint" style={{ padding: 12 }}>No numeric columns.</p>}
      </div>
      <div>
        <div className="label" style={{ marginBottom: 6 }}>Correlation (Pearson r)</div>
        {corr.names.length >= 2 ? <div ref={ref} style={{ height: 320 }} /> : <p className="faint">Needs at least two numeric columns.</p>}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------- Compare
export function CompareModal({ datasets, onClose }) {
  const list = Object.values(datasets);
  const [aId, setA] = useState(list[0]?.id);
  const [bId, setB] = useState(list[1]?.id || list[0]?.id);
  const a = datasets[aId], b = datasets[bId];
  const shared = a && b ? a.columns.filter((c) => b.columns.some((d) => d.name === c.name)) : [];
  const [key, setKey] = useState(shared.find((c) => c.type !== 'number')?.name);
  const [measure, setMeasure] = useState(shared.find((c) => c.type === 'number')?.name);
  const [agg, setAgg] = useState('sum');
  const res = useMemo(() => (a && b && key && measure ? compareDatasets(a, b, { key, measure, agg }) : null), [a, b, key, measure, agg]);
  const ref = useRef(null);

  useEffect(() => {
    if (!ref.current || !res) return;
    const inst = echarts.init(ref.current);
    inst.setOption({
      backgroundColor: 'transparent',
      legend: { top: 0, textStyle: { color: '#9aa3b5' }, icon: 'roundRect', itemWidth: 10, itemHeight: 10 },
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, backgroundColor: '#1f2531', borderColor: 'rgba(255,255,255,.12)', textStyle: { color: '#eef0f5' }, valueFormatter: (v) => fmt(v) },
      grid: { left: 8, right: 8, top: 34, bottom: 8, containLabel: true },
      xAxis: { type: 'category', data: res.keys, axisLabel: { color: '#9aa3b5', hideOverlap: true }, axisTick: { show: false }, axisLine: { lineStyle: { color: '#3a4150' } } },
      yAxis: { type: 'value', splitLine: { lineStyle: { color: '#262c38' } }, axisLabel: { color: '#9aa3b5', formatter: (v) => fmt(v) } },
      series: [
        { name: a.name, type: 'bar', data: res.rows.map((r) => r.a), itemStyle: { color: PALETTE[0], borderRadius: [4, 4, 0, 0] }, barMaxWidth: 28 },
        { name: b.name === a.name ? `${b.name} (B)` : b.name, type: 'bar', data: res.rows.map((r) => r.b), itemStyle: { color: PALETTE[1], borderRadius: [4, 4, 0, 0] }, barMaxWidth: 28 },
      ],
    });
    const ro = new ResizeObserver(() => inst.resize()); ro.observe(ref.current);
    return () => { ro.disconnect(); inst.dispose(); };
  }, [res, a, b]);

  return (
    <Modal title="Compare datasets" onClose={onClose} width={1000}>
      {list.length < 2 && <p className="faint">Tip: add a second dataset (e.g. another year) to compare. You can also compare a dataset with itself.</p>}
      <div className="editor-grid" style={{ gridTemplateColumns: 'repeat(5, minmax(0, 1fr))' }}>
        <label className="field"><span>Dataset A</span><select className="select select-sm" value={aId} onChange={(e) => setA(e.target.value)}>{list.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
        <label className="field"><span>Dataset B</span><select className="select select-sm" value={bId} onChange={(e) => setB(e.target.value)}>{list.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
        <label className="field"><span>Match on</span><select className="select select-sm" value={key || ''} onChange={(e) => setKey(e.target.value)}><option value="">Choose…</option>{shared.map((c) => <option key={c.name}>{c.name}</option>)}</select></label>
        <label className="field"><span>Measure</span><select className="select select-sm" value={measure || ''} onChange={(e) => setMeasure(e.target.value)}><option value="">Choose…</option>{shared.filter((c) => c.type === 'number').map((c) => <option key={c.name}>{c.name}</option>)}</select></label>
        <label className="field"><span>Aggregate</span><select className="select select-sm" value={agg} onChange={(e) => setAgg(e.target.value)}>{['sum', 'avg', 'count', 'min', 'max'].map((x) => <option key={x}>{x}</option>)}</select></label>
      </div>
      {!shared.length && <p className="form-error">These datasets have no columns with the same name to match on.</p>}
      {res && (
        <>
          <div className="stat-grid" style={{ gridTemplateColumns: 'repeat(4, 1fr)' }}>
            <div><b>{fmt(res.statsA.sum)}</b><span>Total A</span></div>
            <div><b>{fmt(res.statsB.sum)}</b><span>Total B</span></div>
            <div><b>{res.statsA.sum ? `${(((res.statsB.sum - res.statsA.sum) / Math.abs(res.statsA.sum)) * 100).toFixed(1)}%` : '–'}</b><span>Change A → B</span></div>
            <div><b>{res.correlation != null ? res.correlation.toFixed(2) : '–'}</b><span>Correlation r</span></div>
          </div>
          <div ref={ref} style={{ height: 300 }} />
          <div className="data-table-wrap" style={{ maxHeight: 240 }}>
            <table className="data-table">
              <thead><tr><th>{key}</th><th>A</th><th>B</th><th>Difference</th><th>Change %</th></tr></thead>
              <tbody>{res.rows.map((r) => <tr key={r.key}><td>{r.key}</td><td className="num">{fmt(r.a)}</td><td className="num">{fmt(r.b)}</td><td className={`num ${r.diff > 0 ? 'pos' : r.diff < 0 ? 'neg' : ''}`}>{r.diff === null ? '–' : `${r.diff > 0 ? '+' : ''}${fmt(r.diff)}`}</td><td className="num">{r.pct === null ? '–' : `${r.pct > 0 ? '+' : ''}${r.pct.toFixed(1)}%`}</td></tr>)}</tbody>
            </table>
          </div>
        </>
      )}
    </Modal>
  );
}
