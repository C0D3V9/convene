import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { History } from 'lucide-react';
import { TopBar, EmptyState } from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { formatDate } from '../lib/util.js';
import { useAuth } from '../lib/auth.jsx';

export default function HistoryPage() {
  const { user } = useAuth();
  const [list, setList] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => { api('/meetings').then((r) => setList(r.meetings)).catch((e) => setError(e.message)); }, []);
  return (
    <div>
      <TopBar />
      <main className="page">
        <h1 style={{ fontSize: 26, marginBottom: 18 }}>Meeting history</h1>
        {error && <div className="form-error">{error}</div>}
        {list === null && !error ? <div className="skeleton" style={{ height: 200 }} /> : list?.length === 0 ? (
          <div className="card"><EmptyState icon={<History size={22} />} title="No meetings yet">Meetings you host or attend will appear here with attendance and talk-time summaries.</EmptyState></div>
        ) : (
          <div className="card history-table">
            <table>
              <thead><tr><th>Meeting</th><th>Code</th><th>Last active</th><th>Attendees</th><th>Role</th><th /></tr></thead>
              <tbody>
                {list?.map((m) => (
                  <tr key={m.code}>
                    <td><b>{m.title}</b>{m.endedAt && <span className="chip" style={{ marginLeft: 8 }}>Ended</span>}</td>
                    <td className="mono faint">{m.code}</td>
                    <td className="faint">{formatDate(m.lastActive || m.createdAt)}</td>
                    <td>{m.attendees || 0}</td>
                    <td>{m.hostId === user.id ? <span className="chip chip-brass">Host</span> : <span className="chip">Guest</span>}</td>
                    <td style={{ textAlign: 'right' }}><Link className="btn btn-sm btn-ghost" to={`/history/${m.code}`}>Summary</Link><Link className="btn btn-sm btn-accent" to={`/m/${m.code}`}>Join</Link></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </main>
    </div>
  );
}
