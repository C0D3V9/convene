import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3, Database, Download, FileJson, FilePlus2, FolderOpen, GitCompareArrows, MoreHorizontal, Plus, Presentation, Radio,
  Save, Sparkles, Table2, Trash2, X, Filter, MousePointer2, Eye, FileText,
} from 'lucide-react';
import ChartWidget, { chartRegistry } from './ChartWidget.jsx';
import WidgetEditor, { suggestWidget, autoTitle } from './WidgetEditor.jsx';
import { CompareModal, DatasetModal, ImportModal } from './DatasetTools.jsx';
import { Menu, Modal, EmptyState } from '../ui.jsx';
import { useToast } from '../../lib/toast.jsx';
import { useAuth } from '../../lib/auth.jsx';
import { api, getServerConfig } from '../../lib/api.js';
import { serializeDashboard } from '../../data/dashReducer.js';
import { kpiValue } from '../../data/charts.js';
import { fmt } from '../../data/transform.js';
import { downloadBlob, formatDate } from '../../lib/util.js';
import { SAMPLES } from '../../data/samples.js';

const QUICK_TYPES = [
  ['bar', 'Bar'], ['line', 'Line'], ['donut', 'Donut'], ['scatter', 'Scatter'], ['heatmap', 'Heatmap'], ['map', 'Map'], ['kpi', 'KPI'], ['table', 'Table'],
];

/** Pick a chart for a hand-picked set of columns. */
function widgetForColumns(ds, names, filters) {
  const cols = names.map((n) => ds.columns.find((c) => c.name === n)).filter(Boolean);
  const nums = cols.filter((c) => c.type === 'number');
  const cats = cols.filter((c) => c.type !== 'number');
  const geo = cats.find((c) => /country|nation/i.test(c.name));
  let w = suggestWidget(ds);
  const date = cats.find((c) => c.type === 'date');
  if (geo && nums.length) w = { ...w, type: 'map', x: geo.name, ys: [nums[0].name], size: 'lg' };
  else if (nums.length >= 2 && !cats.length) w = { ...w, type: 'scatter', x: nums[0].name, ys: [nums[1].name], series: undefined, trend: true };
  else if (cats.length >= 2) w = { ...w, type: 'heatmap', x: cats[1].name, y2: cats[0].name, ys: nums[0] ? [nums[0].name] : [], agg: nums[0] ? 'sum' : 'count' };
  else if (cats.length === 1) w = { ...w, type: date ? 'line' : 'bar', x: cats[0].name, ys: nums.slice(0, 2).map((c) => c.name), agg: nums.length ? 'sum' : 'count', dateUnit: date ? 'month' : undefined, sort: date ? 'x' : 'value-desc' };
  else if (nums.length === 1) w = { ...w, type: 'kpi', ys: [nums[0].name], size: 'sm' };
  w.filters = filters?.filter((f) => f.col) || [];
  w.title = autoTitle(w);
  return w;
}

function useThrottle(fn, ms) {
  const last = useRef(0);
  return useCallback((...args) => { const now = Date.now(); if (now - last.current >= ms) { last.current = now; fn(...args); } }, [fn, ms]);
}

export default function DataStudio({ dashboard, dispatch, collab = null, onClose }) {
  const toast = useToast();
  const { user } = useAuth();
  const [modal, setModal] = useState(null); // {kind, ...}
  const [localFocus, setLocalFocus] = useState(null);
  const [pointers, setPointers] = useState({});
  const [remoteHover, setRemoteHover] = useState({});
  const [savedId, setSavedId] = useState(null);
  const boardRef = useRef(null);
  const { datasets, widgets, filters } = dashboard;
  const datasetList = Object.values(datasets);
  const widgetList = useMemo(() => Object.values(widgets).sort((a, b) => (a.order ?? a.updatedAt ?? 0) - (b.order ?? b.updatedAt ?? 0)), [widgets]);
  const selfSid = collab?.selfSid;
  const presenter = dashboard.presenter;
  const iPresent = !!collab && presenter === selfSid;
  const focusId = (collab && dashboard.focus) || localFocus;
  const focused = focusId ? widgets[focusId] : null;

  // ---- collaboration: live cursors + mirrored hover -----------------------------------------------
  useEffect(() => {
    if (!collab) return;
    const onPointer = (e) => {
      const p = e.detail;
      setPointers((cur) => ({ ...cur, [p.sid]: { ...cur[p.sid], ...p, at: Date.now() } }));
      if (p.widgetId !== undefined) setRemoteHover((cur) => ({ ...cur, [p.sid]: p.hover ? { widgetId: p.widgetId, name: p.hover } : null }));
    };
    collab.client.addEventListener('pointer', onPointer);
    const sweep = setInterval(() => setPointers((cur) => Object.fromEntries(Object.entries(cur).filter(([, p]) => Date.now() - p.at < 4000))), 1000);
    return () => { collab.client.removeEventListener('pointer', onPointer); clearInterval(sweep); };
  }, [collab]);

  const sendPointer = useThrottle((p) => collab?.client.sendPointer(p), 60);
  const onMove = (e) => {
    if (!collab || !boardRef.current) return;
    const r = boardRef.current.getBoundingClientRect();
    sendPointer({ x: (e.clientX - r.left) / r.width, y: e.clientY - r.top + boardRef.current.scrollTop });
  };
  const hoverByWidget = useMemo(() => {
    const m = {};
    for (const h of Object.values(remoteHover)) if (h) m[h.widgetId] = h.name;
    return m;
  }, [remoteHover]);

  // ---- dataset / widget operations ------------------------------------------------------------
  async function addDataset(ds) {
    if (collab) {
      const bytes = JSON.stringify(ds).length;
      const { maxDatasetBytes } = await getServerConfig().catch(() => ({ maxDatasetBytes: 8e6 }));
      if (bytes > maxDatasetBytes) { toast.error(`This dataset is ${(bytes / 1e6).toFixed(1)} MB, above the ${(maxDatasetBytes / 1e6).toFixed(0)} MB sharing limit. Remove some columns or rows first.`); return false; }
    }
    dispatch({ type: 'dataset.put', dataset: ds });
    return true;
  }

  async function onImported(ds) {
    if (!(await addDataset(ds))) return;
    setModal({ kind: 'dataset', id: ds.id });
    toast.success(`Imported “${ds.name}” · ${ds.rows.length.toLocaleString()} rows${collab ? ' · shared with everyone' : ''}`);
  }

  function saveWidget(w) {
    dispatch({ type: 'widget.put', widget: { ...w, order: w.order ?? Date.now() } });
    setModal(null);
  }

  function crossFilter(datasetId, col, value) {
    const cur = filters?.[datasetId] || [];
    const exists = cur.find((f) => f.col === col && f.op === 'eq' && String(f.value) === String(value));
    const next = exists ? cur.filter((f) => f !== exists) : [...cur.filter((f) => f.col !== col), { col, op: 'eq', value }];
    dispatch({ type: 'filters.set', filters: { ...filters, [datasetId]: next } });
  }

  function focusWidget(id, everyone) {
    if (everyone && collab) dispatch({ type: 'focus.set', widgetId: id });
    else if (collab && dashboard.focus === id) dispatch({ type: 'focus.set', widgetId: null });
    else setLocalFocus(localFocus === id ? null : id);
  }

  async function quickStart(sampleId) {
    const s = SAMPLES.find((x) => x.id === sampleId);
    const ds = s.make();
    if (!(await addDataset(ds))) return;
    const plan = {
      sales: [{ type: 'kpi', ys: ['Revenue'] }, { type: 'kpi', ys: ['Units'] }, { type: 'kpi', ys: ['Satisfaction'], agg: 'avg' }, { type: 'kpi', ys: ['Cost'] },
        { type: 'area', x: 'Date', ys: ['Revenue'], series: 'Region', dateUnit: 'month', size: 'lg', stack: true }, { type: 'donut', x: 'Product', ys: ['Revenue'] }, { type: 'hbar', x: 'Region', ys: ['Revenue'], sort: 'value-desc', series: 'Channel' }],
      countries: [{ type: 'map', x: 'Country', ys: ['GDP (USD T)'], size: 'full' }, { type: 'scatter', x: 'GDP (USD T)', ys: ['Life expectancy'], series: 'Region', sizeCol: 'Population (M)', labelCol: 'Country', trend: false }, { type: 'bar', x: 'Region', ys: ['Population (M)'], sort: 'value-desc' }],
      traffic: [{ type: 'heatmap', x: 'Hour', y2: 'Day', ys: ['Visits'], size: 'full' }, { type: 'line', x: 'Hour', ys: ['Visits', 'Signups'] }, { type: 'bar', x: 'Day', ys: ['Signups'] }],
      team: [{ type: 'scatter', x: 'Tenure (years)', ys: ['Performance score'], series: 'Team', trend: true, size: 'lg' }, { type: 'bar', x: 'Team', ys: ['Performance score'], agg: 'avg' }, { type: 'kpi', ys: ['Performance score'], agg: 'avg' }],
    }[sampleId];
    let order = Date.now();
    for (const p of plan) {
      const w = { ...suggestWidget(ds, p.type), ...p, datasetId: ds.id, order: order++ };
      if (!p.size) w.size = p.type === 'kpi' ? 'sm' : 'md';
      w.title = autoTitle(w);
      dispatch({ type: 'widget.put', widget: w });
    }
  }

  // ---- export / save -------------------------------------------------------------------------------------
  function exportJSON() {
    downloadBlob(new Blob([JSON.stringify(serializeDashboard(dashboard))], { type: 'application/json' }), `${dashboard.title || 'dashboard'}.convene.json`);
  }
  function importJSON() {
    const input = Object.assign(document.createElement('input'), { type: 'file', accept: '.json' });
    input.onchange = async () => {
      try {
        const state = JSON.parse(await input.files[0].text());
        if (!state.widgets || !state.datasets) throw new Error('Not a Convene dashboard file');
        dispatch({ type: 'state.load', state });
        toast.success('Dashboard loaded');
      } catch (e) { toast.error(e.message); }
    };
    input.click();
  }
  function exportReport() {
    const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const parts = widgetList.map((w) => {
      const ds = datasets[w.datasetId];
      const inst = chartRegistry.get(w.id);
      let body = '';
      if (w.type === 'kpi' && ds) { const k = kpiValue(w, ds, filters?.[w.datasetId]); body = `<div class="kpi">${esc(fmt(k.value))}</div><div class="muted">${esc(k.label)}</div>`; }
      else if (inst) body = `<img alt="${esc(w.title)}" src="${inst.getDataURL({ type: 'png', pixelRatio: 2, backgroundColor: '#141821' })}">`;
      else body = '<p class="muted">(table — see the CSV export)</p>';
      return `<section><h2>${esc(w.title)}</h2><p class="muted">${esc(ds?.name || 'Live data')}</p>${body}</section>`;
    }).join('');
    const dsList = datasetList.map((d) => `<li><b>${esc(d.name)}</b> — ${d.rows.length.toLocaleString()} rows × ${d.columns.length} columns (${esc(d.source)})</li>`).join('');
    const activeFilters = Object.entries(filters || {}).flatMap(([id, fs]) => fs.map((f) => `${esc(datasets[id]?.name)}: ${esc(f.col)} = ${esc(f.value)}`));
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>${esc(dashboard.title)}</title><style>
      body{font-family:"Segoe UI",system-ui,sans-serif;background:#0a0c11;color:#eef0f5;max-width:1100px;margin:0 auto;padding:40px 24px}
      h1{margin:0 0 4px}h2{font-size:17px;margin:0}.muted{color:#9aa3b5;margin:4px 0 12px}
      main{display:grid;grid-template-columns:repeat(auto-fill,minmax(480px,1fr));gap:18px}
      section{background:#141821;border:1px solid rgba(255,255,255,.08);border-radius:16px;padding:18px}
      img{width:100%;border-radius:8px}.kpi{font-size:40px;font-weight:700}
    </style></head><body><h1>${esc(dashboard.title)}</h1><p class="muted">Report generated ${new Date().toLocaleString()} with Convene${activeFilters.length ? ` · Filters: ${activeFilters.join('; ')}` : ''}</p>
    <p class="muted">Data sources:</p><ul>${dsList}</ul><main>${parts}</main></body></html>`;
    downloadBlob(new Blob([html], { type: 'text/html' }), `${dashboard.title || 'report'}.html`);
  }
  async function saveToAccount() {
    try {
      const { id } = await api(`/dashboards${savedId ? `/${savedId}` : ''}`, { method: 'PUT', body: { title: dashboard.title, state: serializeDashboard(dashboard) } });
      setSavedId(id);
      toast.success('Dashboard saved to your account');
    } catch (e) { toast.error(e.message); }
  }

  const presenterName = collab?.presenterName;
  const following = collab && presenter && !iPresent;

  return (
    <div className="studio" onPointerMove={onMove}>
      <header className="studio-head">
        <BarChart3 size={20} className="brass" />
        <input className="studio-title" value={dashboard.title} onChange={(e) => dispatch({ type: 'meta.set', title: e.target.value })} aria-label="Dashboard title" maxLength={80} />
        {collab && <span className="chip chip-accent hide-sm"><Radio size={12} /> Live · synced with everyone</span>}
        <div className="spacer" />
        {collab && (iPresent
          ? <button className="btn btn-sm btn-danger" onClick={() => dispatch({ type: 'presenter.set', sid: null })}><Presentation size={15} /> Stop presenting</button>
          : <button className="btn btn-sm btn-primary" onClick={() => dispatch({ type: 'presenter.set', sid: selfSid })} disabled={!!presenter}><Presentation size={15} /> Present to everyone</button>)}
        <button className="btn btn-sm btn-outline" onClick={() => setModal({ kind: 'import' })}><FilePlus2 size={15} /> Add data</button>
        <button className="btn btn-sm btn-accent" onClick={() => datasetList.length ? setModal({ kind: 'editor', widget: suggestWidget(datasetList[datasetList.length - 1]) }) : setModal({ kind: 'editor', widget: { id: `w_${Date.now().toString(36)}`, type: 'live', metric: 'demand', size: 'md', title: 'Orders per minute' } })}><Plus size={15} /> Chart</button>
        <Menu trigger={({ toggle }) => <button className="icon-btn" onClick={toggle} aria-label="More dashboard actions"><MoreHorizontal size={18} /></button>}>
          <button onClick={() => setModal({ kind: 'editor', widget: { id: `w_${Date.now().toString(36)}`, type: 'live', metric: collab ? 'talk' : 'demand', size: 'md', title: collab ? 'Talk time per participant' : 'Orders per minute' } })}><Radio size={15} /> Add real-time chart</button>
          <button onClick={() => setModal({ kind: 'compare' })} disabled={!datasetList.length}><GitCompareArrows size={15} /> Compare datasets</button>
          <hr />
          <button onClick={exportReport} disabled={!widgetList.length}><FileText size={15} /> Export report (HTML)</button>
          <button onClick={exportJSON}><FileJson size={15} /> Export dashboard (JSON)</button>
          <button onClick={importJSON}><FolderOpen size={15} /> Open dashboard file…</button>
          {user && !user.guest && <><hr /><button onClick={saveToAccount}><Save size={15} /> Save to my account</button><button onClick={() => setModal({ kind: 'load' })}><FolderOpen size={15} /> Open saved dashboard…</button></>}
          <hr />
          <button className="danger" onClick={() => setModal({ kind: 'confirm-reset' })}><Trash2 size={15} /> Clear dashboard</button>
        </Menu>
        {onClose && <button className="icon-btn" onClick={onClose} aria-label="Close Data Studio" title="Back to the meeting"><X size={18} /></button>}
      </header>

      {following && <div className="studio-banner"><Eye size={15} /> {presenterName} is presenting — changes anyone makes are shared live.</div>}

      <div className="studio-body">
        <aside className="studio-rail">
          <div className="rail-head"><Database size={15} /><b>Datasets</b><div className="spacer" /><button className="icon-btn icon-btn-sm" onClick={() => setModal({ kind: 'import' })} aria-label="Add dataset"><Plus size={16} /></button></div>
          {datasetList.length === 0 && <p className="faint" style={{ fontSize: 13, padding: '4px 4px 10px' }}>No data yet. Import a CSV, Excel or JSON file, or start from a sample.</p>}
          {datasetList.map((d) => (
            <div className="ds-item" key={d.id}>
              <button className="ds-main" onClick={() => setModal({ kind: 'dataset', id: d.id })} title="Preview, filter and clean">
                <Table2 size={16} /><div><div className="ds-name">{d.name}</div><div className="faint ds-meta">{d.rows.length.toLocaleString()} rows · {d.columns.length} cols</div></div>
              </button>
              <Menu trigger={({ toggle }) => <button className="icon-btn icon-btn-sm" onClick={toggle} aria-label={`Actions for ${d.name}`}><MoreHorizontal size={15} /></button>}>
                <button onClick={() => setModal({ kind: 'dataset', id: d.id })}><Table2 size={15} /> Preview & clean</button>
                {QUICK_TYPES.map(([t, label]) => <button key={t} onClick={() => setModal({ kind: 'editor', widget: suggestWidget(d, t) })}><Sparkles size={15} /> New {label.toLowerCase()} chart</button>)}
                <button onClick={() => { const blob = new Blob([JSON.stringify(d)], { type: 'application/json' }); downloadBlob(blob, `${d.name}.json`); }}><Download size={15} /> Download (JSON)</button>
                <hr />
                <button className="danger" onClick={() => dispatch({ type: 'dataset.remove', id: d.id })}><Trash2 size={15} /> Remove dataset & its charts</button>
              </Menu>
            </div>
          ))}
          {Object.entries(filters || {}).some(([, f]) => f?.length) && (
            <div className="rail-filters">
              <div className="rail-head"><Filter size={15} /><b>Cross-filters</b></div>
              {Object.entries(filters).flatMap(([id, fs]) => (fs || []).map((f, i) => (
                <span key={`${id}${i}`} className="chip chip-brass" title={datasets[id]?.name}>{f.col}: {String(f.value)}
                  <button className="chip-x" aria-label="Remove filter" onClick={() => dispatch({ type: 'filters.set', filters: { ...filters, [id]: fs.filter((x) => x !== f) } })}><X size={12} /></button></span>
              )))}
              <button className="btn btn-sm btn-ghost" onClick={() => dispatch({ type: 'filters.set', filters: {} })}>Clear all</button>
            </div>
          )}
          <p className="faint rail-tip"><MousePointer2 size={13} /> Click a bar, slice or country to filter every chart on that dataset{collab ? ' — for everyone' : ''}.</p>
        </aside>

        <main className="studio-board" ref={boardRef}>
          {widgetList.length === 0 ? (
            <div className="studio-empty">
              <EmptyState icon={<BarChart3 size={24} />} title="Build a dashboard together">
                Import your own data, or load a sample to see every chart type{collab ? '. Everything you add is shared with the meeting in real time' : ''}.
              </EmptyState>
              <div className="sample-grid" style={{ maxWidth: 720, margin: '0 auto' }}>
                {SAMPLES.map((s) => <button key={s.id} className="sample" onClick={() => quickStart(s.id)}><Sparkles size={18} /><div><b>{s.name} dashboard</b><span className="faint">{s.desc}</span></div></button>)}
              </div>
              <div className="row" style={{ justifyContent: 'center', marginTop: 16 }}>
                <button className="btn btn-outline" onClick={() => setModal({ kind: 'import' })}><FilePlus2 size={16} /> Import a file</button>
                <button className="btn btn-ghost" onClick={() => saveWidget({ id: `w_${Date.now().toString(36)}`, type: 'live', metric: collab ? 'talk' : 'demand', size: 'md', title: collab ? 'Talk time per participant' : 'Orders per minute' })}><Radio size={16} /> Add a real-time chart</button>
              </div>
            </div>
          ) : (
            <div className="widget-grid">
              {widgetList.map((w) => {
                // a chart isn't filtered by its own selection: it keeps every category and highlights the chosen one
                const all = filters?.[w.datasetId];
                const own = all?.find((f) => f.col === w.x && f.op === 'eq');
                const fs = own ? all.filter((f) => f !== own) : all;
                return (
                <ChartWidget
                  key={w.id} widget={w} ds={datasets[w.datasetId]} filters={fs} collab={collab}
                  remoteHover={hoverByWidget[w.id] ?? (own ? String(own.value) : undefined)}
                  onEdit={() => setModal({ kind: 'editor', widget: w })}
                  onRemove={() => dispatch({ type: 'widget.remove', id: w.id })}
                  onDuplicate={() => dispatch({ type: 'widget.put', widget: { ...w, id: `w_${Date.now().toString(36)}`, title: `${w.title} (copy)`, order: (w.order ?? 0) + 0.5 } })}
                  onCrossFilter={(col, value) => crossFilter(w.datasetId, col, value)}
                  onFocus={(mode) => focusWidget(w.id, mode === 'everyone')}
                  onHover={collab ? (name) => collab.client.sendPointer({ widgetId: w.id, hover: name }) : undefined}
                />
                );
              })}
            </div>
          )}
          {collab && Object.values(pointers).filter((p) => p.x != null).map((p) => (
            <div key={p.sid} className="cursor" style={{ left: `${p.x * 100}%`, top: p.y, '--c': p.color }}>
              <MousePointer2 size={16} fill="currentColor" /><span>{p.name}</span>
            </div>
          ))}
        </main>
      </div>

      {focused && (
        <div className="focus-overlay" onMouseDown={(e) => e.target === e.currentTarget && focusWidget(focused.id, false)}>
          <div className="focus-card">
            {collab && dashboard.focus === focused.id && <div className="studio-banner" style={{ margin: 0 }}><Presentation size={15} /> Spotlighted for everyone <button className="btn btn-sm btn-ghost" onClick={() => dispatch({ type: 'focus.set', widgetId: null })}>End spotlight</button></div>}
            <ChartWidget widget={{ ...focused, size: 'full' }} ds={datasets[focused.datasetId]} filters={filters?.[focused.datasetId]} collab={collab} height={Math.max(360, window.innerHeight * 0.62)}
              onCrossFilter={(col, value) => crossFilter(focused.datasetId, col, value)} onFocus={() => focusWidget(focused.id, false)} onEdit={() => setModal({ kind: 'editor', widget: focused })} focused />
          </div>
        </div>
      )}

      {modal?.kind === 'import' && <ImportModal onClose={() => setModal(null)} onImported={onImported} />}
      {modal?.kind === 'dataset' && datasets[modal.id] && (
        <DatasetModal ds={datasets[modal.id]} onClose={() => setModal(null)}
          onSave={async (d) => { if (await addDataset(d)) { toast.success('Dataset updated'); setModal(null); } }}
          onCreateChart={async (d, cols, f) => { if (d !== datasets[modal.id] && !(await addDataset(d))) return; setModal({ kind: 'editor', widget: widgetForColumns(d, cols, f) }); }} />
      )}
      {modal?.kind === 'editor' && (
        <Modal title={widgets[modal.widget.id] ? 'Edit chart' : 'New chart'} onClose={() => setModal(null)} width={720}>
          <WidgetEditor widget={modal.widget} datasets={datasets} onSave={saveWidget} onCancel={() => setModal(null)} inMeeting={!!collab} />
        </Modal>
      )}
      {modal?.kind === 'compare' && <CompareModal datasets={datasets} onClose={() => setModal(null)} />}
      {modal?.kind === 'load' && <LoadModal onClose={() => setModal(null)} onLoad={(d) => { dispatch({ type: 'state.load', state: d.state }); setSavedId(d.id); setModal(null); toast.success(`Opened “${d.title}”`); }} />}
      {modal?.kind === 'confirm-reset' && (
        <Modal title="Clear the dashboard?" onClose={() => setModal(null)} footer={<><button className="btn btn-ghost" onClick={() => setModal(null)}>Cancel</button><button className="btn btn-danger" onClick={() => { dispatch({ type: 'state.reset' }); setModal(null); }}>Clear</button></>}>
          <p className="muted">All datasets and charts will be removed{collab ? ' for everyone in the meeting' : ''}. Saved copies in your account are not affected.</p>
        </Modal>
      )}
    </div>
  );
}

function LoadModal({ onClose, onLoad }) {
  const toast = useToast();
  const [list, setList] = useState(null);
  useEffect(() => { api('/dashboards').then((r) => setList(r.dashboards)).catch((e) => { toast.error(e.message); setList([]); }); }, [toast]);
  return (
    <Modal title="Open saved dashboard" onClose={onClose}>
      {list === null ? <div className="spinner" /> : list.length === 0 ? <p className="muted">You haven’t saved any dashboards yet.</p> : (
        <div className="stack">
          {list.map((d) => (
            <div key={d.id} className="row card" style={{ padding: '10px 14px' }}>
              <div style={{ flex: 1 }}><b>{d.title}</b><div className="faint" style={{ fontSize: 12.5 }}>{formatDate(d.updated_at)} · {(d.bytes / 1024).toFixed(0)} KB</div></div>
              <button className="btn btn-sm btn-ghost" onClick={() => api(`/dashboards/${d.id}`, { method: 'DELETE' }).then(() => setList(list.filter((x) => x.id !== d.id)))} aria-label="Delete"><Trash2 size={14} /></button>
              <button className="btn btn-sm btn-accent" onClick={() => api(`/dashboards/${d.id}`).then((r) => onLoad(r.dashboard)).catch((e) => toast.error(e.message))}>Open</button>
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
}
