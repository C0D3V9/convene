import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import * as echarts from 'echarts';
import { ArrowLeft, Download } from 'lucide-react';
import { TopBar } from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { downloadBlob, formatClock, formatDate, formatDuration } from '../lib/util.js';
import { toCSV } from '../data/transform.js';
import { PALETTE } from '../data/charts.js';

export default function SummaryPage() {
  const { code } = useParams();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const chartRef = useRef(null);
  useEffect(() => { api(`/meetings/${code}/summary`).then(setData).catch((e) => setError(e.message)); }, [code]);

  // one row per person (people can join several times)
  const people = useMemo(() => {
    if (!data) return [];
    const m = new Map();
    for (const a of data.attendance) {
      const k = a.user_id || a.name;
      const p = m.get(k) || { name: a.name, first: a.joined_at, last: a.left_at || Date.now(), present: 0, talk: 0, sessions: 0 };
      p.first = Math.min(p.first, a.joined_at); p.last = Math.max(p.last, a.left_at || Date.now());
      p.present += (a.left_at || Date.now()) - a.joined_at; p.talk += a.talk_ms; p.sessions++;
      m.set(k, p);
    }
    return [...m.values()].sort((a, b) => b.talk - a.talk);
  }, [data]);

  useEffect(() => {
    if (!chartRef.current || !people.length) return;
    const inst = echarts.init(chartRef.current);
    inst.setOption({
      backgroundColor: 'transparent',
      tooltip: { trigger: 'item', backgroundColor: '#1f2531', borderColor: 'rgba(255,255,255,.12)', textStyle: { color: '#eef0f5' }, formatter: (p) => `${p.name}<br/><b>${formatDuration(p.value)}</b> speaking` },
      grid: { left: 8, right: 60, top: 8, bottom: 8, containLabel: true },
      xAxis: { type: 'value', splitLine: { lineStyle: { color: '#262c38' } }, axisLabel: { color: '#9aa3b5', formatter: (v) => formatDuration(v) } },
      yAxis: { type: 'category', inverse: true, data: people.map((p) => p.name), axisTick: { show: false }, axisLine: { lineStyle: { color: '#3a4150' } }, axisLabel: { color: '#9aa3b5' } },
      series: [{ type: 'bar', data: people.map((p) => p.talk), barMaxWidth: 22, itemStyle: { color: PALETTE[0], borderRadius: [0, 4, 4, 0] }, label: { show: true, position: 'right', color: '#9aa3b5', formatter: (p) => formatDuration(p.value) } }],
    });
    const ro = new ResizeObserver(() => inst.resize()); ro.observe(chartRef.current);
    return () => { ro.disconnect(); inst.dispose(); };
  }, [people]);

  const exportCSV = () => downloadBlob(new Blob([toCSV(['Name', 'First joined', 'Last left', 'Minutes present', 'Seconds speaking', 'Sessions'], people.map((p) => [p.name, new Date(p.first).toISOString(), new Date(p.last).toISOString(), Math.round(p.present / 60000), Math.round(p.talk / 1000), p.sessions]))], { type: 'text/csv' }), `attendance-${code}.csv`);
  const total = people.reduce((s, p) => s + p.talk, 0);

  return (
    <div>
      <TopBar />
      <main className="page">
        <Link to="/history" className="btn btn-ghost btn-sm" style={{ marginBottom: 12 }}><ArrowLeft size={15} /> History</Link>
        {error && <div className="form-error">{error}</div>}
        {!data && !error && <div className="skeleton" style={{ height: 300 }} />}
        {data && (
          <>
            <div className="row" style={{ flexWrap: 'wrap', marginBottom: 20 }}>
              <div style={{ flex: 1 }}>
                <h1 style={{ fontSize: 26 }}>{data.meeting.title}</h1>
                <p className="faint">{formatDate(data.meeting.createdAt)} · <span className="mono">{data.meeting.code}</span>{data.meeting.endedAt ? ' · ended' : ''}</p>
              </div>
              <button className="btn btn-outline btn-sm" onClick={exportCSV} disabled={!people.length}><Download size={15} /> Attendance CSV</button>
            </div>
            <div className="summary-grid">
              <div className="card summary-stats">
                <div><b>{people.length}</b><span>people attended</span></div>
                <div><b>{formatDuration(total)}</b><span>total talk time</span></div>
                <div><b>{data.messages.length}</b><span>chat messages</span></div>
              </div>
              <section className="card" style={{ padding: 18 }}>
                <h3 style={{ marginBottom: 10 }}>Talk time</h3>
                {people.length ? <div ref={chartRef} style={{ height: Math.max(160, people.length * 36) }} /> : <p className="faint">No attendance recorded.</p>}
              </section>
              <section className="card history-table" style={{ padding: 0 }}>
                <table>
                  <thead><tr><th>Name</th><th>Joined</th><th>Left</th><th>Present</th><th>Speaking</th><th>Share of talk</th></tr></thead>
                  <tbody>{people.map((p) => (
                    <tr key={p.name}><td><b>{p.name}</b></td><td className="faint">{formatClock(p.first)}</td><td className="faint">{formatClock(p.last)}</td><td>{formatDuration(p.present)}</td><td>{formatDuration(p.talk)}</td>
                      <td><div className="share-bar"><i style={{ width: `${total ? (p.talk / total) * 100 : 0}%` }} /></div><span className="faint" style={{ fontSize: 12 }}>{total ? Math.round((p.talk / total) * 100) : 0}%</span></td></tr>
                  ))}</tbody>
                </table>
              </section>
              <section className="card" style={{ padding: 18 }}>
                <h3 style={{ marginBottom: 10 }}>Chat transcript</h3>
                {data.messages.length === 0 ? <p className="faint">No messages.</p> : (
                  <div className="transcript">{data.messages.map((m) => <div key={m.id}><span className="faint mono">{formatClock(m.created_at)}</span> <b>{m.name}</b> {m.text}</div>)}</div>
                )}
              </section>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
