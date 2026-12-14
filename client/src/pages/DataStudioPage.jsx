import { useEffect, useReducer } from 'react';
import { TopBar } from '../components/ui.jsx';
import DataStudio from '../components/data/DataStudio.jsx';
import { applyDashOp, emptyDashboard, serializeDashboard } from '../data/dashReducer.js';

const KEY = 'convene.studio';

function load() {
  try { const s = JSON.parse(localStorage.getItem(KEY)); return s ? { ...emptyDashboard(), ...s, title: s.title || 'My dashboard' } : { ...emptyDashboard(), title: 'My dashboard' }; } catch { return { ...emptyDashboard(), title: 'My dashboard' }; }
}

/** Standalone Data Studio (outside meetings). Autosaves to this browser. */
export default function DataStudioPage() {
  const [state, dispatch] = useReducer((s, op) => applyDashOp(s, op, 'local'), undefined, load);
  useEffect(() => {
    const t = setTimeout(() => {
      try { localStorage.setItem(KEY, JSON.stringify(serializeDashboard(state))); } catch { /* quota exceeded: large datasets aren't autosaved */ }
    }, 500);
    return () => clearTimeout(t);
  }, [state]);

  return (
    <div className="studio-page">
      <TopBar />
      <div className="studio-page-body">
        <DataStudio dashboard={state} dispatch={dispatch} />
      </div>
    </div>
  );
}
