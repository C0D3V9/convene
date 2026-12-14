import { useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { api } from '../lib/api.js';
import { MediaEngine } from '../media/MediaEngine.js';
import { MeetingClient } from '../rtc/MeetingClient.js';

// A headless synthetic participant (loaded in a hidden iframe by "Add test participants").
// It uses its own in-memory guest token, never the real user's stored session.
const NAMES = ['Avery Chen', 'Jordan Patel', 'Sam Okafor', 'Riley Novak', 'Morgan Silva', 'Casey Lindqvist', 'Taylor Haddad', 'Jamie Moreau', 'Quinn Takahashi', 'Rowan Adeyemi', 'Parker Ivanova', 'Drew Castillo'];

export default function BotPage() {
  const { code } = useParams();
  const [params] = useSearchParams();
  const i = Number(params.get('i') || 1);
  const [status, setStatus] = useState('starting');

  useEffect(() => {
    let client, engine, cancelled = false;
    (async () => {
      const name = `${NAMES[(i - 1) % NAMES.length]} (test)`;
      const { token } = await api('/auth/guest', { method: 'POST', body: { name }, token: null });
      if (cancelled) return;
      engine = new MediaEngine({ synthetic: { seed: i, name } });
      await engine.init();
      client = new MeetingClient({ code, engine, token, view: 'grid' });
      client.subscribe(() => setStatus(client.getSnapshot().status));
      client.connect();
    })().catch((e) => setStatus(`error: ${e.message}`));
    return () => { cancelled = true; client?.dispose(); engine?.dispose(); };
  }, [code, i]);

  return <div style={{ padding: 8, fontSize: 12 }}>Test participant {i}: {status}</div>;
}
