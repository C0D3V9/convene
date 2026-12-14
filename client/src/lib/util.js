export const initials = (name = '') => name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? '').join('') || '?';

export const formatClock = (ts) => new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
export const formatDate = (ts) => new Date(ts).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });

export function formatDuration(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`;
}

export const meetingUrl = (code) => `${location.origin}/m/${code}`;

/** Accepts a bare code, a code without dashes, or a full invite link. */
export function parseMeetingInput(input) {
  const s = String(input || '').trim().toLowerCase();
  const fromUrl = s.match(/\/m\/([a-z]{3}-[a-z]{4}-[a-z]{3})/);
  if (fromUrl) return fromUrl[1];
  const letters = s.replace(/[^a-z]/g, '');
  if (letters.length === 10) return `${letters.slice(0, 3)}-${letters.slice(3, 7)}-${letters.slice(7)}`;
  return /^[a-z]{3}-[a-z]{4}-[a-z]{3}$/.test(s) ? s : null;
}

export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const uid = (p = '') => p + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch {
    const ta = Object.assign(document.createElement('textarea'), { value: text });
    document.body.append(ta); ta.select();
    const ok = document.execCommand('copy'); ta.remove(); return ok;
  }
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const isMac = () => /Mac|iPhone|iPad/.test(navigator.platform);
