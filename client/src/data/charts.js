// Widget config → ECharts option. Visual rules follow the data-viz method:
// fixed-order categorical palette (validated for CVD on this app's dark
// surface), one y-axis only, thin marks, rounded bar ends, a legend whenever
// there are ≥ 2 series, sequential single-hue ramps for magnitude, and a
// hover layer on every chart.
import { aggregate, applyFilters, colIndex, regression, fmt, AGG_LABEL } from './transform.js';
import { matchCountry } from './geo.js';

export const PALETTE = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'];
export const SEQ_RAMP = ['#0e3d7e', '#1757ac', '#2370cd', '#338ced', '#6aabf1', '#9dc8f7', '#cce3fd'];
export const DIVERGING = ['#1b64be', '#519ced', '#9dc8f7', '#383838', '#f5a3a3', '#eb6263', '#b83232'];
export const OTHER_GRAY = '#6b7280';
const INK = { primary: '#eef0f5', secondary: '#9aa3b5', grid: '#262c38', axis: '#3a4150', surface: '#141821' };

export const CHART_TYPES = [
  { id: 'bar', label: 'Bar' }, { id: 'hbar', label: 'Horizontal bar' }, { id: 'stacked', label: 'Stacked bar' },
  { id: 'line', label: 'Line' }, { id: 'area', label: 'Area' },
  { id: 'pie', label: 'Pie' }, { id: 'donut', label: 'Donut' },
  { id: 'scatter', label: 'Scatter' }, { id: 'heatmap', label: 'Heatmap' }, { id: 'map', label: 'Geographic map' },
  { id: 'kpi', label: 'KPI tile' }, { id: 'table', label: 'Table' }, { id: 'live', label: 'Real-time' },
];

const base = () => ({
  backgroundColor: 'transparent',
  textStyle: { color: INK.secondary, fontFamily: '"Segoe UI Variable Text","Segoe UI",system-ui,sans-serif' },
  animationDuration: 450,
  animationDurationUpdate: 350,
  tooltip: {
    backgroundColor: '#1f2531', borderColor: 'rgba(255,255,255,.12)', borderWidth: 1, padding: [8, 12],
    textStyle: { color: INK.primary, fontSize: 12.5 }, extraCssText: 'border-radius:10px;box-shadow:0 8px 24px rgba(0,0,0,.4);',
    valueFormatter: (v) => (typeof v === 'number' ? fmt(v) : v),
  },
  legend: { show: false, top: 0, left: 0, icon: 'roundRect', itemWidth: 10, itemHeight: 10, itemGap: 14, textStyle: { color: INK.secondary }, type: 'scroll', pageTextStyle: { color: INK.secondary } },
  grid: { left: 8, right: 16, top: 36, bottom: 8, containLabel: true },
});
const catAxis = (data, extra = {}) => ({
  type: 'category', data, axisLine: { lineStyle: { color: INK.axis } }, axisTick: { show: false },
  axisLabel: { color: INK.secondary, hideOverlap: true }, ...extra,
});
const valAxis = (extra = {}) => ({
  type: 'value', splitLine: { lineStyle: { color: INK.grid } }, axisLabel: { color: INK.secondary, formatter: (v) => fmt(v) }, ...extra,
});

/** Colours follow the entity: series keep their slot regardless of filters. */
export function colorFor(widget, name, index) {
  if (widget.colors?.[name]) return widget.colors[name];
  if (widget.color && index === 0) return widget.color;
  return PALETTE[index % PALETTE.length];
}

export function widgetRows(widget, ds, globalFilters = []) {
  return applyFilters(ds, [...(globalFilters || []), ...(widget.filters || [])]);
}

export function buildOption(widget, ds, globalFilters) {
  const rows = widgetRows(widget, ds, globalFilters);
  const t = widget.type;
  const opt = base();
  const meta = { rowCount: rows.length };

  if (['bar', 'hbar', 'stacked', 'line', 'area'].includes(t)) {
    const { categories, series } = aggregate(ds, rows, { x: widget.x, ys: widget.ys || [], agg: widget.agg || 'sum', series: widget.series, dateUnit: widget.dateUnit, sort: widget.sort || 'x', limit: widget.limit || 0 });
    // fold series beyond 8 into "Other" rather than inventing new hues
    let ser = series;
    if (ser.length > 8) {
      const keep = ser.slice(0, 7);
      const rest = ser.slice(7);
      keep.push({ name: 'Other', data: categories.map((_, i) => rest.reduce((s, se) => s + (se.data[i] || 0), 0)), other: true });
      ser = keep;
    }
    const horizontal = t === 'hbar';
    const stacked = t === 'stacked' || (t === 'area' && widget.stack);
    const isLine = t === 'line' || t === 'area';
    opt.legend.show = ser.length >= 2;
    opt.grid.top = ser.length >= 2 ? 36 : 14;
    opt.tooltip.trigger = 'axis';
    opt.tooltip.axisPointer = isLine ? { type: 'line', lineStyle: { color: 'rgba(255,255,255,.35)' } } : { type: 'shadow', shadowStyle: { color: 'rgba(255,255,255,.04)' } };
    const cat = catAxis(categories, isLine ? { boundaryGap: false } : {});
    opt.xAxis = horizontal ? valAxis() : cat;
    opt.yAxis = horizontal ? { ...cat, inverse: true } : valAxis();
    opt.series = ser.map((s, i) => {
      const color = s.other ? OTHER_GRAY : colorFor(widget, s.name, i);
      const common = { name: s.name, data: s.data, itemStyle: { color }, emphasis: { focus: 'series' } };
      if (isLine) {
        return {
          ...common, type: 'line', smooth: widget.smooth ?? false, showSymbol: categories.length <= 24, symbolSize: 8, symbol: 'circle',
          lineStyle: { width: 2, color }, connectNulls: false, stack: stacked ? 'total' : undefined,
          areaStyle: t === 'area' ? { opacity: stacked ? 0.55 : 0.18, color } : undefined,
          endLabel: widget.labels && ser.length <= 4 ? { show: true, formatter: '{a}', color: INK.secondary } : undefined,
        };
      }
      const radius = horizontal ? [0, 4, 4, 0] : [4, 4, 0, 0];
      return {
        ...common, type: 'bar', stack: stacked ? 'total' : undefined,
        itemStyle: { color, borderRadius: stacked ? (i === ser.length - 1 ? radius : 0) : radius, borderColor: INK.surface, borderWidth: stacked ? 1 : 0 },
        barMaxWidth: 42, barGap: '12%', barCategoryGap: '28%',
        label: widget.labels ? { show: true, position: stacked ? 'inside' : horizontal ? 'right' : 'top', color: stacked ? '#fff' : INK.secondary, fontSize: 11, formatter: (p) => fmt(p.value) } : undefined,
      };
    });
    if (categories.length > 40 && !horizontal) opt.dataZoom = [{ type: 'inside' }, { type: 'slider', height: 18, bottom: 0, borderColor: 'transparent', backgroundColor: '#1a1f2a', fillerColor: 'rgba(148,179,255,.18)', textStyle: { color: INK.secondary } }];
    if (opt.dataZoom) opt.grid.bottom = 30;
    meta.categories = categories;
    meta.series = ser.map((s) => s.name);
    meta.table = { columns: [widget.x, ...ser.map((s) => s.name)], rows: categories.map((c, i) => [c, ...ser.map((s) => s.data[i])]) };
    return { option: opt, meta };
  }

  if (t === 'pie' || t === 'donut') {
    const { categories, series } = aggregate(ds, rows, { x: widget.x, ys: widget.ys?.slice(0, 1) || [], agg: widget.agg || 'sum', sort: 'value-desc' });
    let data = categories.map((c, i) => ({ name: c, value: series[0]?.data[i] ?? 0 })).filter((d) => d.value > 0);
    const max = widget.limit || 7;
    if (data.length > max) {
      const other = data.slice(max).reduce((s, d) => s + d.value, 0);
      data = [...data.slice(0, max), { name: 'Other', value: other, other: true }];
    }
    const total = data.reduce((s, d) => s + d.value, 0);
    opt.legend.show = true;
    opt.legend.orient = 'vertical'; opt.legend.left = 'right'; opt.legend.top = 'middle';
    opt.legend.formatter = (name) => { const d = data.find((x) => x.name === name); return `${name}  ${total ? Math.round((d.value / total) * 100) : 0}%`; };
    opt.tooltip.trigger = 'item';
    opt.tooltip.formatter = (p) => `${p.marker} ${p.name}<br/><b>${fmt(p.value)}</b> · ${p.percent}%`;
    opt.series = [{
      type: 'pie', radius: t === 'donut' ? ['52%', '78%'] : ['0%', '78%'], center: ['36%', '52%'], avoidLabelOverlap: true,
      itemStyle: { borderColor: INK.surface, borderWidth: 2, borderRadius: t === 'donut' ? 4 : 2 },
      label: { show: widget.labels ?? false, color: INK.secondary, formatter: '{d}%' },
      data: data.map((d, i) => ({ ...d, itemStyle: { color: d.other ? OTHER_GRAY : colorFor(widget, d.name, i) } })),
      emphasis: { scaleSize: 6 },
    }];
    if (t === 'donut') {
      opt.graphic = [{ type: 'text', left: '36%', top: '46%', style: { text: fmt(total), fill: INK.primary, font: '600 20px "Segoe UI Variable Display","Segoe UI",system-ui', textAlign: 'center' } },
        { type: 'text', left: '36%', top: '56%', style: { text: 'Total', fill: INK.secondary, font: '12px system-ui', textAlign: 'center' } }];
    }
    meta.table = { columns: [widget.x, 'Value', '%'], rows: data.map((d) => [d.name, d.value, total ? +((d.value / total) * 100).toFixed(1) : 0]) };
    return { option: opt, meta };
  }

  if (t === 'scatter') {
    const xi = colIndex(ds, widget.x), yi = colIndex(ds, widget.ys?.[0]);
    const si = widget.series ? colIndex(ds, widget.series) : -1;
    const zi = widget.sizeCol ? colIndex(ds, widget.sizeCol) : -1;
    const li = widget.labelCol ? colIndex(ds, widget.labelCol) : -1;
    const groups = new Map();
    for (const r of rows) {
      if (typeof r[xi] !== 'number' || typeof r[yi] !== 'number') continue;
      const k = si >= 0 ? String(r[si] ?? '(empty)') : 'All';
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push([r[xi], r[yi], zi >= 0 ? r[zi] : null, li >= 0 ? r[li] : null]);
    }
    // all-pairs colour safety: three hues at most, the rest folds into grey "Other"
    let entries = [...groups.entries()].sort((a, b) => b[1].length - a[1].length);
    if (entries.length > 4) entries = [...entries.slice(0, 3), ['Other', entries.slice(3).flatMap((e) => e[1])]];
    const zs = rows.map((r) => r[zi]).filter((v) => typeof v === 'number');
    const zmax = zs.length ? Math.max(...zs) : 1;
    opt.legend.show = entries.length >= 2;
    opt.grid.top = entries.length >= 2 ? 36 : 14;
    opt.tooltip.trigger = 'item';
    opt.tooltip.formatter = (p) => `${p.data[3] ? `<b>${p.data[3]}</b><br/>` : ''}${p.seriesName !== 'All' ? `${p.marker}${p.seriesName}<br/>` : ''}${widget.x}: <b>${fmt(p.data[0])}</b><br/>${widget.ys[0]}: <b>${fmt(p.data[1])}</b>${p.data[2] != null ? `<br/>${widget.sizeCol}:<b>${fmt(p.data[2])}</b>` : ''}`;
    opt.xAxis = valAxis({ name: widget.x, nameLocation: 'middle', nameGap: 26, scale: true, splitLine: { lineStyle: { color: INK.grid } } });
    opt.yAxis = valAxis({ name: widget.ys?.[0], nameLocation: 'middle', nameGap: 44, scale: true });
    opt.grid.bottom = 24; opt.grid.left = 16;
    opt.series = entries.map(([name, pts], i) => ({
      name, type: 'scatter', data: pts,
      symbolSize: zi >= 0 ? (d) => 8 + 26 * Math.sqrt(Math.max(0, d[2] ?? 0) / zmax) : 9,
      itemStyle: { color: name === 'Other' ? OTHER_GRAY : colorFor(widget, name, i), opacity: 0.82, borderColor: INK.surface, borderWidth: 1.5 },
      emphasis: { focus: 'series', itemStyle: { opacity: 1 } },
    }));
    if (widget.trend) {
      const all = entries.flatMap(([, p]) => p);
      const reg = regression(all);
      if (reg) {
        const xs = all.map((p) => p[0]);
        const x0 = Math.min(...xs), x1 = Math.max(...xs);
        opt.series.push({ name: 'Trend', type: 'line', data: [[x0, reg.intercept + reg.slope * x0], [x1, reg.intercept + reg.slope * x1]], showSymbol: false, lineStyle: { type: 'dashed', width: 1.5, color: INK.primary }, tooltip: { show: false }, silent: true });
        meta.trend = reg;
      }
    }
    meta.points = entries.reduce((s, e) => s + e[1].length, 0);
    return { option: opt, meta };
  }

  if (t === 'heatmap') {
    const xi = colIndex(ds, widget.x), yi = colIndex(ds, widget.y2);
    const vi = widget.ys?.[0] ? colIndex(ds, widget.ys[0]) : -1;
    const agg = widget.agg || 'sum';
    const xs = [], ys = [], cells = new Map();
    const order = (arr, v) => { if (!arr.includes(v)) arr.push(v); };
    for (const r of rows) {
      const x = r[xi], y = r[yi];
      if (x === null || y === null) continue;
      order(xs, String(x)); order(ys, String(y));
      const k = `${x}\u0000${y}`;
      if (!cells.has(k)) cells.set(k, []);
      cells.get(k).push(vi >= 0 ? r[vi] : 1);
    }
    if (ds.columns[xi]?.type !== 'string') xs.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    if (ds.columns[yi]?.type !== 'string') ys.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    const data = [];
    let lo = Infinity, hi = -Infinity;
    for (const [k, vals] of cells) {
      const [x, y] = k.split('\u0000');
      const nums = vals.filter((v) => typeof v === 'number');
      const v = agg === 'count' ? vals.length : nums.length ? (agg === 'avg' ? nums.reduce((s, n) => s + n, 0) / nums.length : agg === 'max' ? Math.max(...nums) : agg === 'min' ? Math.min(...nums) : nums.reduce((s, n) => s + n, 0)) : null;
      if (v === null) continue;
      lo = Math.min(lo, v); hi = Math.max(hi, v);
      data.push([xs.indexOf(x), ys.indexOf(y), +v.toFixed(3)]);
    }
    opt.tooltip.trigger = 'item';
    opt.tooltip.formatter = (p) => `${ys[p.data[1]]} · ${xs[p.data[0]]}<br/><b>${fmt(p.data[2])}</b>`;
    opt.grid = { left: 8, right: 16, top: 10, bottom: 46, containLabel: true };
    opt.xAxis = catAxis(xs, { splitArea: { show: false } });
    opt.yAxis = catAxis(ys, { splitArea: { show: false } });
    opt.visualMap = { min: Number.isFinite(lo) ? lo : 0, max: Number.isFinite(hi) ? hi : 1, calculable: true, orient: 'horizontal', left: 'center', bottom: 0, itemHeight: 140, itemWidth: 10, inRange: { color: SEQ_RAMP }, textStyle: { color: INK.secondary }, formatter: (v) => fmt(v) };
    opt.series = [{ type: 'heatmap', data, itemStyle: { borderColor: INK.surface, borderWidth: 2, borderRadius: 3 }, emphasis: { itemStyle: { borderColor: INK.primary, borderWidth: 1 } }, label: { show: widget.labels && xs.length * ys.length <= 80, color: '#fff', fontSize: 10, formatter: (p) => fmt(p.data[2]) } }];
    return { option: opt, meta };
  }

  if (t === 'map') {
    const names = widget._mapNames; // injected by the renderer once the map is registered
    const { categories, series } = aggregate(ds, rows, { x: widget.x, ys: widget.ys?.slice(0, 1) || [], agg: widget.agg || 'sum' });
    const data = [], unmatched = [];
    categories.forEach((c, i) => {
      const n = names ? matchCountry(names, c) : null;
      if (n) data.push({ name: n, value: series[0]?.data[i] ?? 0, label: c }); else unmatched.push(c);
    });
    const vals = data.map((d) => d.value);
    opt.tooltip.trigger = 'item';
    opt.tooltip.formatter = (p) => (p.data ? `${p.data.label || p.name}<br/><b>${fmt(p.value)}</b>` : `${p.name}<br/><span style="opacity:.7">No data</span>`);
    opt.visualMap = { min: vals.length ? Math.min(...vals) : 0, max: vals.length ? Math.max(...vals) : 1, left: 8, bottom: 8, itemHeight: 110, itemWidth: 10, calculable: true, inRange: { color: SEQ_RAMP }, textStyle: { color: INK.secondary }, formatter: (v) => fmt(v) };
    opt.series = [{
      type: 'map', map: 'world', roam: true, zoom: 1.15, scaleLimit: { min: 1, max: 8 }, data, showLegendSymbol: false,
      itemStyle: { areaColor: '#20262f', borderColor: '#0e1117', borderWidth: 0.6 },
      emphasis: { label: { show: false }, itemStyle: { areaColor: '#f2b766' } }, select: { disabled: true },
    }];
    meta.unmatched = unmatched;
    return { option: opt, meta };
  }

  return { option: null, meta };
}

/** Single-number summary for KPI tiles. */
export function kpiValue(widget, ds, globalFilters) {
  const rows = widgetRows(widget, ds, globalFilters);
  const yi = colIndex(ds, widget.ys?.[0]);
  const agg = widget.agg || 'sum';
  const nums = yi >= 0 ? rows.map((r) => r[yi]).filter((v) => typeof v === 'number') : [];
  const value = agg === 'count' ? rows.length : nums.length ? { sum: nums.reduce((s, v) => s + v, 0), avg: nums.reduce((s, v) => s + v, 0) / nums.length, min: Math.min(...nums), max: Math.max(...nums), median: [...nums].sort((a, b) => a - b)[Math.floor(nums.length / 2)] }[agg] : null;
  // sparkline over a date column if available
  let spark = null, delta = null;
  const dateCol = ds.columns.find((c) => c.type === 'date');
  if (dateCol && yi >= 0) {
    const { series } = aggregate(ds, rows, { x: dateCol.name, ys: [widget.ys[0]], agg: agg === 'count' ? 'count' : agg, dateUnit: 'month' });
    spark = series[0]?.data || null;
    if (spark && spark.length >= 2) { const a = spark[spark.length - 2], b = spark[spark.length - 1]; if (a) delta = ((b - a) / Math.abs(a)) * 100; }
  }
  return { value, label: `${AGG_LABEL[agg]} of ${widget.ys?.[0] ?? 'rows'}`, spark, delta, rows: rows.length };
}
