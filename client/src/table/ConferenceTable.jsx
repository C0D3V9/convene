import { useEffect, useRef, useState } from 'react';
import { Camera, Crosshair, Palette, Users } from 'lucide-react';
import { TableScene } from './TableScene.js';
import { BACKGROUNDS } from '../media/backgrounds.js';
import { useTrackElement } from '../media/hooks.js';
import { Menu } from '../components/ui.jsx';
import { downloadBlob } from '../lib/util.js';

const FINISHES = [['walnut', 'Walnut'], ['oak', 'Oak'], ['marble', 'Marble'], ['graphite', 'Graphite']];
const PREF_KEY = 'convene.table';

export default function ConferenceTable({ people, selfTrack, selfName, screenShare, title, overflow = 0 }) {
  const hostRef = useRef(null);
  const sceneRef = useRef(null);
  const pipRef = useRef(null);
  const [prefs, setPrefs] = useState(() => ({ backdrop: 'skyline', finish: 'walnut', focus: true, ...JSON.parse(localStorage.getItem(PREF_KEY) || '{}') }));
  const [error, setError] = useState(null);
  useTrackElement(pipRef, selfTrack);

  useEffect(() => {
    try {
      sceneRef.current = new TableScene(hostRef.current, { title, backdrop: prefs.backdrop, finish: prefs.finish });
    } catch (err) {
      console.error(err);
      setError('3D view needs WebGL, which isn’t available in this browser.');
    }
    return () => { sceneRef.current?.dispose(); sceneRef.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { sceneRef.current?.sync(people); });
  useEffect(() => { sceneRef.current?.setScreenShare(screenShare?.track ?? null, screenShare?.name); }, [screenShare?.track, screenShare?.name]);

  function update(patch) {
    const next = { ...prefs, ...patch };
    setPrefs(next);
    localStorage.setItem(PREF_KEY, JSON.stringify(next));
    const s = sceneRef.current;
    if (!s) return;
    if (patch.backdrop) s.setBackdrop(patch.backdrop);
    if (patch.finish) s.setFinish(patch.finish);
    if ('focus' in patch) s.focusSpeaker = patch.focus;
  }

  async function snapshot() {
    const url = sceneRef.current?.capture();
    if (!url) return;
    downloadBlob(await (await fetch(url)).blob(), `convene-table-${Date.now()}.png`);
  }

  if (error) return <div className="center-screen muted">{error}</div>;

  return (
    <div className="table-stage">
      <div ref={hostRef} className="table-host" />
      {people.length === 0 && (
        <div className="table-empty"><Users size={18} /> You’re the first one at the table. Others will take a seat as they join.</div>
      )}
      <div className="table-toolbar">
        <Menu up align="left" trigger={({ toggle }) => <button className="btn btn-sm glass" onClick={toggle}><Palette size={15} /> Room</button>}>
          <div className="menu-label">Background</div>
          {BACKGROUNDS.map((b) => <button key={b.id} onClick={() => update({ backdrop: b.id })} aria-pressed={prefs.backdrop === b.id}>{prefs.backdrop === b.id ? '● ' : ''}{b.name}</button>)}
          <hr />
          <div className="menu-label">Table</div>
          {FINISHES.map(([id, name]) => <button key={id} onClick={() => update({ finish: id })}>{prefs.finish === id ? '● ' : ''}{name}</button>)}
        </Menu>
        <button className={`btn btn-sm glass ${prefs.focus ? 'on' : ''}`} onClick={() => update({ focus: !prefs.focus })} aria-pressed={prefs.focus} title="Turn the view toward whoever is speaking"><Crosshair size={15} /> Follow speaker</button>
        <button className="btn btn-sm glass" onClick={snapshot} title="Save a picture of the room"><Camera size={15} /> Snapshot</button>
        {overflow > 0 && <span className="chip">+{overflow} more in grid view</span>}
      </div>
      {selfTrack && (
        <div className="table-pip">
          <video ref={pipRef} muted playsInline autoPlay className="mirror" />
          <span>{selfName} (You)</span>
        </div>
      )}
    </div>
  );
}
