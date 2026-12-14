import { useMemo, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { CHART_TYPES, PALETTE } from '../../data/charts.js';
import { AGG_LABEL, OPS } from '../../data/transform.js';
import { LIVE_METRICS } from './live.js';
import { Switch } from '../ui.jsx';

/** Sensible defaults for a new chart on a dataset. */
export function suggestWidget(ds, type) {
  const dateCol = ds.columns.find((c) => c.type === 'date');
  const strCol = ds.columns.find((c) => c.type === 'string');
  const nums = ds.columns.filter((c) => c.type === 'number');
  const t = type || (dateCol ? 'line' : 'bar');
  const w = { id: `w_${Math.random().toString(36).slice(2, 9)}`, type: t, datasetId: ds.id, agg: 'sum', size: 'md', filters: [] };
  if (t === 'scatter') { w.x = nums[0]?.name; w.ys = [nums[1]?.name || nums[0]?.name]; w.series = strCol?.name; w.trend = true; }
  else if (t === 'heatmap') { const strs = ds.columns.filter((c) => c.type !== 'number'); w.x = strs[1]?.name || strs[0]?.name; w.y2 = strs[0]?.name; w.ys = nums[0] ? [nums[0].name] : []; }
  else if (t === 'map') { w.x = ds.columns.find((c) => /country|nation|state|region/i.test(c.name))?.name || strCol?.name; w.ys = nums[0] ? [nums[0].name] : []; w.size = 'lg'; }
  else if (t === 'kpi') { w.ys = nums[0] ? [nums[0].name] : []; w.size = 'sm'; }
  else if (t === 'table') { w.columns = ds.columns.slice(0, 6).map((c) => c.name); w.size = 'lg'; }
  else { w.x = (t === 'line' || t === 'area') && dateCol ? dateCol.name : strCol?.name || dateCol?.name || ds.columns[0]?.name; w.ys = nums[0] ? [nums[0].name] : []; if (dateCol && w.x === dateCol.name) w.dateUnit = 'month'; }
  w.title = autoTitle(w);
  return w;
}

export function autoTitle(w) {
  if (w.type === 'live') return LIVE_METRICS.find((m) => m.id === w.metric)?.label || 'Live data';
  if (w.type === 'table') return 'Data table';
  const y = w.ys?.[0];
  const m = w.agg === 'count' || !y ? 'Count' : `${AGG_LABEL[w.agg] || 'Sum'} of ${y}`;
  if (w.type === 'kpi') return m;
  if (w.type === 'scatter') return `${y} vs ${w.x}`;
  if (w.type === 'heatmap') return `${m} by ${w.y2} and ${w.x}`;
  return `${m} by ${w.x}${w.series ? ` and ${w.series}` : ''}`;
}

export default function WidgetEditor({ widget, datasets, onSave, onCancel, inMeeting }) {
  const [w, setW] = useState(widget);
  const [titleTouched, setTitleTouched] = useState(!!widget.title && widget.title !== autoTitle(widget));
  const ds = datasets[w.datasetId];
  const cols = ds?.columns || [];
  const nums = cols.filter((c) => c.type === 'number');
  const cats = cols.filter((c) => c.type !== 'number');
  const set = (patch) => setW((cur) => { const next = { ...cur, ...patch }; if (!titleTouched) next.title = autoTitle(next); return next; });
  const t = w.type;
  const usesXY = ['bar', 'hbar', 'stacked', 'line', 'area', 'pie', 'donut', 'map'].includes(t);
  const seriesNames = useMemo(() => {
    if (!ds || !w.series) return w.ys || [];
    const i = cols.findIndex((c) => c.name === w.series);
    return [...new Set(ds.rows.map((r) => String(r[i] ?? '(empty)')))].sort().slice(0, 8);
  }, [ds, w.series, w.ys, cols]);

  const colSelect = (value, onChange, list = cols, allowNone = false) => (
    <select className="select select-sm" value={value || ''} onChange={(e) => onChange(e.target.value || undefined)}>
      {allowNone && <option value="">None</option>}
      {!allowNone && !value && <option value="">Choose…</option>}
      {list.map((c) => <option key={c.name} value={c.name}>{c.name} · {c.type}</option>)}
    </select>
  );

  const valid = t === 'live' ? !!w.metric : t === 'table' ? true : t === 'kpi' ? (w.agg === 'count' || !!w.ys?.[0]) : t === 'heatmap' ? w.x && w.y2 : t === 'scatter' ? w.x && w.ys?.[0] : !!w.x;

  return (
    <div className="editor">
      <div className="editor-grid">
        <label className="field"><span>Chart type</span>
          <select className="select select-sm" value={t} onChange={(e) => set({ type: e.target.value, ...(e.target.value === 'live' && !w.metric ? { metric: 'demand' } : {}) })}>
            {CHART_TYPES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
          </select></label>
        {t !== 'live' && (
          <label className="field"><span>Dataset</span>
            <select className="select select-sm" value={w.datasetId || ''} onChange={(e) => set({ datasetId: e.target.value })}>
              {Object.values(datasets).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select></label>
        )}
        <label className="field" style={{ gridColumn: '1 / -1' }}><span>Title</span>
          <input className="input input-sm" value={w.title || ''} onChange={(e) => { setTitleTouched(true); setW({ ...w, title: e.target.value }); }} /></label>

        {t === 'live' && (
          <label className="field" style={{ gridColumn: '1 / -1' }}><span>Live metric</span>
            <select className="select select-sm" value={w.metric} onChange={(e) => set({ metric: e.target.value })}>
              {LIVE_METRICS.filter((m) => inMeeting || !m.meetingOnly).map((m) => <option key={m.id} value={m.id}>{m.label}{m.meetingOnly ? ' (meeting telemetry)' : ''}</option>)}
            </select></label>
        )}

        {usesXY && <label className="field"><span>{t === 'map' ? 'Country column' : t === 'pie' || t === 'donut' ? 'Slices' : 'X axis / group by'}</span>{colSelect(w.x, (x) => set({ x }))}</label>}
        {t === 'scatter' && <label className="field"><span>X (number)</span>{colSelect(w.x, (x) => set({ x }), nums)}</label>}
        {t === 'heatmap' && <>
          <label className="field"><span>Columns (x)</span>{colSelect(w.x, (x) => set({ x }), cats)}</label>
          <label className="field"><span>Rows (y)</span>{colSelect(w.y2, (y2) => set({ y2 }), cats)}</label>
        </>}

        {!['table', 'live'].includes(t) && (
          <label className="field"><span>{t === 'scatter' ? 'Y (number)' : 'Value'}</span>
            {colSelect(w.ys?.[0], (y) => set({ ys: y ? [y, ...(w.ys || []).slice(1)] : [] }), nums, t !== 'scatter')}</label>
        )}
        {!['scatter', 'table', 'live'].includes(t) && (
          <label className="field"><span>Aggregate</span>
            <select className="select select-sm" value={w.agg || 'sum'} onChange={(e) => set({ agg: e.target.value })}>
              {Object.entries(AGG_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select></label>
        )}
        {['bar', 'hbar', 'stacked', 'line', 'area'].includes(t) && <>
          <label className="field"><span>Split into series by</span>{colSelect(w.series, (series) => set({ series, ys: (w.ys || []).slice(0, 1) }), cats, true)}</label>
          {!w.series && nums.length > 1 && (
            <label className="field"><span>Compare with (same unit)</span>
              {colSelect(w.ys?.[1], (y) => set({ ys: [w.ys?.[0], y].filter(Boolean) }), nums.filter((c) => c.name !== w.ys?.[0]), true)}</label>
          )}
          {cols.find((c) => c.name === w.x)?.type === 'date' && (
            <label className="field"><span>Group dates by</span>
              <select className="select select-sm" value={w.dateUnit || 'none'} onChange={(e) => set({ dateUnit: e.target.value })}>
                {['none', 'day', 'month', 'quarter', 'year'].map((u) => <option key={u} value={u}>{u === 'none' ? 'Exact value' : u[0].toUpperCase() + u.slice(1)}</option>)}
              </select></label>
          )}
          <label className="field"><span>Sort</span>
            <select className="select select-sm" value={w.sort || 'x'} onChange={(e) => set({ sort: e.target.value })}>
              <option value="x">By category</option><option value="value-desc">Largest first</option><option value="value-asc">Smallest first</option>
            </select></label>
          <label className="field"><span>Show top</span>
            <select className="select select-sm" value={w.limit || 0} onChange={(e) => set({ limit: +e.target.value })}>
              {[0, 5, 10, 20, 50].map((n) => <option key={n} value={n}>{n ? n : 'All'}</option>)}
            </select></label>
        </>}
        {(t === 'pie' || t === 'donut') && (
          <label className="field"><span>Slices before “Other”</span>
            <select className="select select-sm" value={w.limit || 7} onChange={(e) => set({ limit: +e.target.value })}>{[3, 5, 7, 8].map((n) => <option key={n}>{n}</option>)}</select></label>
        )}
        {t === 'scatter' && <>
          <label className="field"><span>Colour by</span>{colSelect(w.series, (series) => set({ series }), cats, true)}</label>
          <label className="field"><span>Bubble size</span>{colSelect(w.sizeCol, (sizeCol) => set({ sizeCol }), nums, true)}</label>
          <label className="field"><span>Point label</span>{colSelect(w.labelCol, (labelCol) => set({ labelCol }), cats, true)}</label>
        </>}
        {t === 'table' && (
          <div className="field" style={{ gridColumn: '1 / -1' }}><span>Columns</span>
            <div className="chip-picker">{cols.map((c) => {
              const on = (w.columns || []).includes(c.name);
              return <button type="button" key={c.name} className={`chip ${on ? 'chip-accent' : ''}`} onClick={() => set({ columns: on ? w.columns.filter((x) => x !== c.name) : [...(w.columns || []), c.name] })}>{c.name}</button>;
            })}</div></div>
        )}
      </div>

      {t !== 'live' && ds && (
        <div className="field"><span>Filters (this chart only)</span>
          {(w.filters || []).map((f, i) => (
            <div className="row" key={i} style={{ gap: 6 }}>
              {colSelect(f.col, (col) => set({ filters: w.filters.map((x, k) => (k === i ? { ...x, col } : x)) }))}
              <select className="select select-sm" style={{ width: 120 }} value={f.op} onChange={(e) => set({ filters: w.filters.map((x, k) => (k === i ? { ...x, op: e.target.value } : x)) })}>
                {Object.entries(OPS).map(([k, o]) => <option key={k} value={k}>{o.label}</option>)}
              </select>
              {f.op !== 'notnull' && <input className="input input-sm" value={f.value ?? ''} onChange={(e) => set({ filters: w.filters.map((x, k) => (k === i ? { ...x, value: e.target.value } : x)) })} placeholder="value" />}
              <button type="button" className="icon-btn icon-btn-sm" onClick={() => set({ filters: w.filters.filter((_, k) => k !== i) })} aria-label="Remove filter"><X size={14} /></button>
            </div>
          ))}
          <button type="button" className="btn btn-sm btn-ghost" style={{ justifySelf: 'start' }} onClick={() => set({ filters: [...(w.filters || []), { col: cols[0]?.name, op: 'eq', value: '' }] })}><Plus size={14} /> Add filter</button>
        </div>
      )}

      <div className="editor-grid">
        <label className="field"><span>Size</span>
          <select className="select select-sm" value={w.size || 'md'} onChange={(e) => set({ size: e.target.value })}>
            <option value="sm">Small</option><option value="md">Medium</option><option value="lg">Wide</option><option value="full">Full width</option>
          </select></label>
        {!['table', 'heatmap', 'map'].includes(t) && (
          <div className="field"><span>Colours</span>
            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
              {(['pie', 'donut'].includes(t) || w.series ? seriesNames : [w.ys?.[0] || 'value']).slice(0, 8).map((name, i) => (
                <label key={name} className="color-swatch" title={name}>
                  <input type="color" value={w.colors?.[name] || (i === 0 && w.color) || PALETTE[i % PALETTE.length]}
                    onChange={(e) => setW({ ...w, ...(w.series || ['pie', 'donut'].includes(t) ? { colors: { ...w.colors, [name]: e.target.value } } : { color: e.target.value }) })} />
                </label>
              ))}
              {(w.colors || w.color) && <button type="button" className="btn btn-sm btn-ghost" onClick={() => setW({ ...w, colors: undefined, color: undefined })}>Reset</button>}
            </div>
          </div>
        )}
      </div>
      <div className="row" style={{ flexWrap: 'wrap', gap: 16 }}>
        {['bar', 'hbar', 'stacked', 'pie', 'donut', 'heatmap', 'line', 'area'].includes(t) && <Switch checked={w.labels} onChange={(labels) => set({ labels })} label="Value labels" />}
        {['line', 'area'].includes(t) && <Switch checked={w.smooth} onChange={(smooth) => set({ smooth })} label="Smooth lines" />}
        {t === 'area' && <Switch checked={w.stack} onChange={(stack) => set({ stack })} label="Stacked" />}
        {t === 'scatter' && <Switch checked={w.trend} onChange={(trend) => set({ trend })} label="Trend line (least squares)" />}
      </div>

      <div className="row" style={{ justifyContent: 'flex-end' }}>
        <button className="btn btn-ghost" onClick={onCancel}>Cancel</button>
        <button className="btn btn-accent" disabled={!valid} onClick={() => onSave(w)}>Save chart</button>
      </div>
    </div>
  );
}
