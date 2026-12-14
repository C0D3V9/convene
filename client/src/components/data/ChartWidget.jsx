import { memo, useEffect, useMemo, useRef, useState } from 'react';
import * as echarts from 'echarts';
import { Copy, Download, Expand, FileSpreadsheet, MoreHorizontal, Pencil, Trash2, Table2, Radio, TrendingDown, TrendingUp, Focus } from 'lucide-react';
import { buildOption, kpiValue, widgetRows, PALETTE } from '../../data/charts.js';
import { ensureWorldMap } from '../../data/geo.js';
import { fmt, toCSV, colIndex } from '../../data/transform.js';
import { downloadBlob } from '../../lib/util.js';
import { Menu } from '../ui.jsx';
import { useLiveFeed, LIVE_METRICS } from './live.js';

export const chartRegistry = new Map(); // widgetId -> echarts instance (for report export)

function EChart({ option, onClick, onHover, highlight, widgetId, height }) {
  const ref = useRef(null);
  const chart = useRef(null);
  const handlers = useRef({ onClick, onHover });
  handlers.current = { onClick, onHover };

  useEffect(() => {
    const inst = echarts.init(ref.current, null, { renderer: 'canvas' });
    chart.current = inst;
    if (widgetId) chartRegistry.set(widgetId, inst);
    inst.on('click', (p) => handlers.current.onClick?.(p));
    inst.on('mouseover', (p) => handlers.current.onHover?.(p));
    inst.on('globalout', () => handlers.current.onHover?.(null));
    const ro = new ResizeObserver(() => inst.resize());
    ro.observe(ref.current);
    return () => { ro.disconnect(); inst.dispose(); if (widgetId) chartRegistry.delete(widgetId); };
  }, [widgetId]);

  useEffect(() => { if (option) chart.current?.setOption(option, { notMerge: true, lazyUpdate: true }); }, [option]);

  // mirror a collaborator's hover / the active cross-filter (re-applied after every option change)
  useEffect(() => {
    const inst = chart.current;
    if (!inst || !highlight) return;
    const t = setTimeout(() => inst.dispatchAction({ type: 'highlight', name: highlight }), 30);
    return () => { clearTimeout(t); if (!inst.isDisposed()) inst.dispatchAction({ type: 'downplay', name: highlight }); };
  }, [highlight, option]);

  return <div ref={ref} className="echart" style={{ height }} />;
}

function Sparkline({ data, color = PALETTE[0] }) {
  if (!data || data.length < 2) return null;
  const vals = data.map((v) => v ?? 0);
  const lo = Math.min(...vals), hi = Math.max(...vals), span = hi - lo || 1;
  const pts = vals.map((v, i) => `${(i / (vals.length - 1)) * 100},${28 - ((v - lo) / span) * 26}`).join(' ');
  return <svg className="sparkline" viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden><polyline points={pts} fill="none" stroke={color} strokeWidth="2" vectorEffect="non-scaling-stroke" /></svg>;
}

function KpiBody({ widget, ds, filters }) {
  const k = useMemo(() => kpiValue(widget, ds, filters), [widget, ds, filters]);
  const up = k.delta !== null && k.delta >= 0;
  return (
    <div className="kpi">
      <div className="kpi-value">{fmt(k.value)}</div>
      <div className="kpi-label">{k.label}</div>
      {k.delta !== null && (
        <div className={`kpi-delta ${up ? 'up' : 'down'}`}>{up ? <TrendingUp size={14} /> : <TrendingDown size={14} />} {up ? '+' : ''}{k.delta.toFixed(1)}% <span className="faint">vs previous month</span></div>
      )}
      <Sparkline data={k.spark} color={widget.color || PALETTE[0]} />
    </div>
  );
}

function TableBody({ widget, ds, filters }) {
  const rows = useMemo(() => widgetRows(widget, ds, filters), [widget, ds, filters]);
  const cols = (widget.columns?.length ? widget.columns : ds.columns.map((c) => c.name)).filter((c) => colIndex(ds, c) >= 0);
  const idx = cols.map((c) => colIndex(ds, c));
  return (
    <div className="mini-table">
      <table>
        <thead><tr>{cols.map((c) => <th key={c}>{c}</th>)}</tr></thead>
        <tbody>{rows.slice(0, 200).map((r, i) => <tr key={i}>{idx.map((j, k) => <td key={k} className={typeof r[j] === 'number' ? 'num' : ''}>{r[j] === null ? <span className="faint">—</span> : typeof r[j] === 'number' ? fmt(r[j]) : String(r[j])}</td>)}</tr>)}</tbody>
      </table>
      {rows.length > 200 && <div className="faint" style={{ padding: 8, fontSize: 12 }}>Showing 200 of {rows.length.toLocaleString()} rows</div>}
    </div>
  );
}

function LiveBody({ widget, feed, height }) {
  const metric = LIVE_METRICS.find((m) => m.id === widget.metric) || LIVE_METRICS[0];
  const option = useMemo(() => metric.option(feed, widget), [feed, metric, widget]);
  if (!feed.length) return <div className="center-screen faint" style={{ height }}><span className="row"><Radio size={16} /> Waiting for live data…</span></div>;
  return <EChart option={option} widgetId={widget.id} height={height} />;
}

function ChartWidget({ widget, ds, filters, onEdit, onRemove, onDuplicate, onCrossFilter, onFocus, onHover, remoteHover, collab, focused, height = 260 }) {
  const [mapNames, setMapNames] = useState(null);
  const [showTable, setShowTable] = useState(false);
  const live = widget.type === 'live';
  const feed = useLiveFeed(live ? collab : undefined, live);

  useEffect(() => { if (widget.type === 'map') ensureWorldMap(echarts).then(setMapNames); }, [widget.type]);

  const built = useMemo(() => {
    if (!ds || ['kpi', 'table', 'live'].includes(widget.type)) return null;
    if (widget.type === 'map' && !mapNames) return null;
    try { return buildOption({ ...widget, _mapNames: mapNames }, ds, filters); } catch (err) { console.error(err); return { error: err.message }; }
  }, [widget, ds, filters, mapNames]);

  const missing = !live && !ds;
  const crossCol = ['bar', 'hbar', 'stacked', 'line', 'area', 'pie', 'donut', 'map'].includes(widget.type) ? widget.x : null;

  function exportPNG() {
    const inst = chartRegistry.get(widget.id);
    if (!inst) return;
    const url = inst.getDataURL({ type: 'png', pixelRatio: 2, backgroundColor: '#141821' });
    fetch(url).then((r) => r.blob()).then((b) => downloadBlob(b, `${widget.title || 'chart'}.png`));
  }
  function exportCSV() {
    if (built?.meta?.table) return downloadBlob(new Blob([toCSV(built.meta.table.columns, built.meta.table.rows)], { type: 'text/csv' }), `${widget.title || 'chart'}.csv`);
    if (ds) downloadBlob(new Blob([toCSV(ds.columns.map((c) => c.name), widgetRows(widget, ds, filters))], { type: 'text/csv' }), `${widget.title || 'data'}.csv`);
  }

  return (
    <div className={`widget size-${widget.size || 'md'} ${focused ? 'focused' : ''}`} data-widget={widget.id}>
      <div className="widget-head">
        <div className="widget-title">
          <h4>{widget.title || 'Untitled chart'}</h4>
          <div className="faint widget-sub">{live ? <><span className="live-dot" /> Live · {LIVE_METRICS.find((m) => m.id === widget.metric)?.label}</> : ds ? `${ds.name}${built?.meta?.rowCount != null ? ` · ${built.meta.rowCount.toLocaleString()} rows` : ''}` : 'Dataset removed'}</div>
        </div>
        {built?.meta?.table && <button className={`icon-btn icon-btn-sm ${showTable ? 'active' : ''}`} onClick={() => setShowTable((s) => !s)} title="Show data table" aria-label="Show data table"><Table2 size={15} /></button>}
        {onFocus && <button className="icon-btn icon-btn-sm" onClick={onFocus} title={focused ? 'Close' : 'Expand'} aria-label="Expand"><Expand size={15} /></button>}
        <Menu trigger={({ toggle }) => <button className="icon-btn icon-btn-sm" onClick={toggle} aria-label="Chart options"><MoreHorizontal size={16} /></button>}>
          {onEdit && <button onClick={onEdit}><Pencil size={15} /> Edit chart</button>}
          {onFocus && collab && <button onClick={() => onFocus('everyone')}><Focus size={15} /> Spotlight for everyone</button>}
          {onDuplicate && <button onClick={onDuplicate}><Copy size={15} /> Duplicate</button>}
          {!['kpi', 'table'].includes(widget.type) && <button onClick={exportPNG}><Download size={15} /> Download PNG</button>}
          {!live && <button onClick={exportCSV}><FileSpreadsheet size={15} /> Download data (CSV)</button>}
          {onRemove && <><hr /><button className="danger" onClick={onRemove}><Trash2 size={15} /> Remove</button></>}
        </Menu>
      </div>
      <div className="widget-body" style={{ minHeight: widget.type === 'kpi' ? 120 : height }}>
        {missing ? <div className="center-screen faint">The dataset for this chart was removed.</div>
          : built?.error ? <div className="center-screen faint">Can’t draw this chart: {built.error}</div>
          : showTable && built?.meta?.table ? (
            <div className="mini-table" style={{ height }}>
              <table><thead><tr>{built.meta.table.columns.map((c) => <th key={c}>{c}</th>)}</tr></thead>
                <tbody>{built.meta.table.rows.map((r, i) => <tr key={i}>{r.map((v, j) => <td key={j} className={typeof v === 'number' ? 'num' : ''}>{typeof v === 'number' ? fmt(v) : v ?? '—'}</td>)}</tr>)}</tbody></table>
            </div>
          ) : widget.type === 'kpi' ? <KpiBody widget={widget} ds={ds} filters={filters} />
          : widget.type === 'table' ? <div style={{ height }}><TableBody widget={widget} ds={ds} filters={filters} /></div>
          : live ? <LiveBody widget={widget} feed={feed} height={height} />
          : built?.option ? (
            <EChart option={built.option} widgetId={widget.id} height={height}
              highlight={remoteHover}
              onClick={(p) => { if (crossCol && p?.name && p.componentType === 'series') onCrossFilter?.(crossCol, p.data?.label || p.name); }}
              onHover={(p) => onHover?.(p?.name ?? null)} />
          ) : <div className="center-screen"><div className="spinner" /></div>}
        {built?.meta?.unmatched?.length > 0 && <div className="faint widget-note">Not on map: {built.meta.unmatched.slice(0, 5).join(', ')}{built.meta.unmatched.length > 5 ? ` +${built.meta.unmatched.length - 5}` : ''}</div>}
        {built?.meta?.trend && <div className="faint widget-note">Trend: y = {fmt(built.meta.trend.slope, 3)}x + {fmt(built.meta.trend.intercept, 2)}</div>}
      </div>
    </div>
  );
}

export default memo(ChartWidget);
