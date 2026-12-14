// Real-time data feed for live charts.
//  - In a meeting: the server streams one tick per second containing business
//    KPIs (simulated market stream) and real meeting telemetry (talk time and
//    network round-trip for every participant, reported by their clients).
//  - Solo Data Studio: a local generator with the same shape.
import { useEffect, useState } from 'react';
import { PALETTE } from '../../data/charts.js';
import { fmt } from '../../data/transform.js';
import { formatDuration } from '../../lib/util.js';

const WINDOW = 90; // seconds kept on screen

let localTimer = null, localSubs = new Set(), localState = { demand: 52, latency: 38, conversion: 3.1, t: 0 };
function localTick() {
  const s = localState; s.t++;
  const walk = (v, mean, vol, lo, hi) => Math.min(hi, Math.max(lo, v + (mean - v) * 0.08 + (Math.random() - 0.5) * vol));
  s.demand = walk(s.demand, 55 + 12 * Math.sin(s.t / 18), 7, 0, 120);
  s.latency = walk(s.latency, 40, 9, 5, 200);
  s.conversion = walk(s.conversion, 3.2, 0.35, 0.2, 9);
  const tick = { at: Date.now(), series: { demand: s.demand, latency: s.latency, conversion: s.conversion }, peers: [] };
  localSubs.forEach((fn) => fn(tick));
}

export function useLiveFeed(collab, enabled = true) {
  const [feed, setFeed] = useState([]);
  useEffect(() => {
    if (!enabled) return;
    const push = (tick) => setFeed((f) => [...f.slice(-(WINDOW - 1)), tick]);
    if (collab?.client) {
      const fn = (e) => push(e.detail);
      collab.client.addEventListener('live', fn);
      collab.client.subscribeLive(true);
      return () => { collab.client.removeEventListener('live', fn); collab.client.subscribeLive(false); };
    }
    localSubs.add(push);
    if (!localTimer) localTimer = setInterval(localTick, 1000);
    return () => { localSubs.delete(push); if (!localSubs.size) { clearInterval(localTimer); localTimer = null; } };
  }, [collab?.client, enabled]);
  return feed;
}

const INK = { secondary: '#9aa3b5', grid: '#262c38', axis: '#3a4150' };
const timeAxis = (feed) => ({ type: 'category', data: feed.map((t) => new Date(t.at).toLocaleTimeString([], { minute: '2-digit', second: '2-digit' })), boundaryGap: false, axisLine: { lineStyle: { color: INK.axis } }, axisTick: { show: false }, axisLabel: { color: INK.secondary, hideOverlap: true } });
const tooltip = { trigger: 'axis', backgroundColor: '#1f2531', borderColor: 'rgba(255,255,255,.12)', textStyle: { color: '#eef0f5' }, axisPointer: { type: 'line', lineStyle: { color: 'rgba(255,255,255,.35)' } } };

function kpiLine(key, label, unit, color) {
  return (feed, widget) => ({
    backgroundColor: 'transparent', animation: false, tooltip: { ...tooltip, valueFormatter: (v) => `${fmt(v)}${unit}` },
    grid: { left: 8, right: 56, top: 14, bottom: 8, containLabel: true },
    xAxis: timeAxis(feed),
    yAxis: { type: 'value', scale: true, splitLine: { lineStyle: { color: INK.grid } }, axisLabel: { color: INK.secondary } },
    series: [{
      name: label, type: 'line', data: feed.map((t) => +t.series[key].toFixed(2)), showSymbol: false, smooth: true,
      lineStyle: { width: 2, color: widget.color || color }, itemStyle: { color: widget.color || color },
      areaStyle: { color: { type: 'linear', x: 0, y: 0, x2: 0, y2: 1, colorStops: [{ offset: 0, color: `${widget.color || color}55` }, { offset: 1, color: `${widget.color || color}00` }] } },
      endLabel: { show: true, color: '#eef0f5', formatter: (p) => `${fmt(p.value)}${unit}` },
    }],
  });
}

export const LIVE_METRICS = [
  { id: 'demand', label: 'Orders per minute', option: kpiLine('demand', 'Orders / min', '', PALETTE[0]) },
  { id: 'latency', label: 'API latency (ms)', option: kpiLine('latency', 'Latency', ' ms', PALETTE[1]) },
  { id: 'conversion', label: 'Conversion rate (%)', option: kpiLine('conversion', 'Conversion', '%', PALETTE[2]) },
  {
    id: 'talk', label: 'Talk time per participant', meetingOnly: true,
    option: (feed, widget) => {
      const last = feed[feed.length - 1];
      const peers = [...(last?.peers || [])].sort((a, b) => b.talkMs - a.talkMs);
      return {
        backgroundColor: 'transparent', animationDurationUpdate: 800,
        tooltip: { trigger: 'item', backgroundColor: '#1f2531', borderColor: 'rgba(255,255,255,.12)', textStyle: { color: '#eef0f5' }, formatter: (p) => `${p.name}<br/><b>${formatDuration(p.value)}</b>` },
        grid: { left: 8, right: 60, top: 8, bottom: 8, containLabel: true },
        xAxis: { type: 'value', splitLine: { lineStyle: { color: INK.grid } }, axisLabel: { color: INK.secondary, formatter: (v) => formatDuration(v) } },
        yAxis: { type: 'category', inverse: true, data: peers.map((p) => p.name), axisLine: { lineStyle: { color: INK.axis } }, axisTick: { show: false }, axisLabel: { color: INK.secondary } },
        series: [{
          type: 'bar', realtimeSort: false, barMaxWidth: 22,
          data: peers.map((p) => ({ value: p.talkMs, itemStyle: { color: p.speaking ? '#f2b766' : widget.color || PALETTE[0], borderRadius: [0, 4, 4, 0] } })),
          label: { show: true, position: 'right', color: INK.secondary, formatter: (p) => formatDuration(p.value) },
        }],
      };
    },
  },
  {
    id: 'rtt', label: 'Network round-trip per participant (ms)', meetingOnly: true,
    option: (feed) => {
      const names = [...new Set(feed.flatMap((t) => t.peers.map((p) => p.name)))].slice(0, 8);
      return {
        backgroundColor: 'transparent', animation: false, tooltip: { ...tooltip, valueFormatter: (v) => (v == null ? '–' : `${Math.round(v)} ms`) },
        legend: { show: names.length >= 2, top: 0, textStyle: { color: INK.secondary }, icon: 'roundRect', itemWidth: 10, itemHeight: 10 },
        grid: { left: 8, right: 16, top: names.length >= 2 ? 32 : 12, bottom: 8, containLabel: true },
        xAxis: timeAxis(feed),
        yAxis: { type: 'value', splitLine: { lineStyle: { color: INK.grid } }, axisLabel: { color: INK.secondary } },
        series: names.map((n, i) => ({ name: n, type: 'line', showSymbol: false, connectNulls: true, lineStyle: { width: 2, color: PALETTE[i] }, itemStyle: { color: PALETTE[i] }, data: feed.map((t) => t.peers.find((p) => p.name === n)?.rtt ?? null) })),
      };
    },
  },
];
