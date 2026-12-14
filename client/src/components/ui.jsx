import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, NavLink } from 'react-router-dom';
import { LogOut, X } from 'lucide-react';
import { initials } from '../lib/util.js';
import { useAuth } from '../lib/auth.jsx';

export function Logo({ size = 28, withText = true }) {
  return (
    <Link to="/" className="brand" aria-label="Convene home">
      <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden>
        <defs>
          <linearGradient id="lg-table" x1="0" x2="1"><stop offset="0" stopColor="#f6c47e" /><stop offset="1" stopColor="#e39d3f" /></linearGradient>
        </defs>
        <circle cx="32" cy="32" r="30" fill="#151a25" stroke="rgba(255,255,255,.08)" />
        <ellipse cx="32" cy="37" rx="17" ry="8.5" fill="none" stroke="url(#lg-table)" strokeWidth="4" />
        <circle cx="32" cy="18" r="5" fill="#94b3ff" />
        <circle cx="14.5" cy="29" r="4" fill="#94b3ff" opacity=".8" />
        <circle cx="49.5" cy="29" r="4" fill="#94b3ff" opacity=".8" />
      </svg>
      {withText && <span>Convene</span>}
    </Link>
  );
}

export function Avatar({ name, color = '#94b3ff', size = 36, ring = false }) {
  return (
    <span className="avatar" style={{ width: size, height: size, background: color, fontSize: size * 0.38, boxShadow: ring ? `0 0 0 3px var(--surface), 0 0 0 5px ${color}` : undefined }}>
      {initials(name)}
    </span>
  );
}

export function Modal({ title, onClose, children, footer, width }) {
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose?.();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return createPortal(
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={title} style={width ? { width: `min(${width}px, 100%)` } : undefined}>
        <div className="modal-head">
          <h2>{title}</h2>
          {onClose && <button className="icon-btn" onClick={onClose} aria-label="Close"><X size={18} /></button>}
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

/** Small dropdown menu anchored to a trigger. */
export function Menu({ trigger, children, align = 'right', up = false }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e) => { if (!ref.current?.contains(e.target)) setOpen(false); };
    const onKey = (e) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);
  return (
    <div ref={ref} style={{ position: 'relative', display: 'inline-flex' }}>
      {trigger({ open, toggle: () => setOpen((o) => !o) })}
      {open && (
        <div className="menu" style={{ [align]: 0, ...(up ? { bottom: 'calc(100% + 8px)' } : { top: 'calc(100% + 6px)' }) }} onClick={() => setOpen(false)} role="menu">
          {children}
        </div>
      )}
    </div>
  );
}

export function Switch({ checked, onChange, label, disabled }) {
  return (
    <label className="switch" style={disabled ? { opacity: 0.5, pointerEvents: 'none' } : undefined}>
      <input type="checkbox" checked={!!checked} onChange={(e) => onChange(e.target.checked)} disabled={disabled} />
      <span className="track" />
      {label && <span>{label}</span>}
    </label>
  );
}

export function Seg({ value, onChange, options, label }) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={value === o.value} onClick={() => onChange(o.value)} title={o.title}>
          {o.icon}{o.label}
        </button>
      ))}
    </div>
  );
}

export function TopBar({ children }) {
  const { user, logout } = useAuth();
  return (
    <header className="topbar">
      <Logo />
      <nav className="nav hide-sm">
        <NavLink to="/" end>Meetings</NavLink>
        <NavLink to="/studio">Data Studio</NavLink>
        {user && !user.guest && <NavLink to="/history">History</NavLink>}
      </nav>
      <div className="spacer" />
      {children}
      {user && !user.guest ? (
        <Menu trigger={({ toggle }) => (
          <button className="icon-btn" style={{ width: 40, height: 40 }} onClick={toggle} aria-label="Account menu"><Avatar name={user.name} color={user.color} size={34} /></button>
        )}>
          <div style={{ padding: '8px 12px 10px' }}><div style={{ fontWeight: 650 }}>{user.name}</div><div className="faint" style={{ fontSize: 12.5 }}>{user.email}</div></div>
          <hr />
          <button onClick={logout}><LogOut size={16} /> Sign out</button>
        </Menu>
      ) : (
        <div className="row"><Link className="btn btn-ghost btn-sm" to="/login">Sign in</Link><Link className="btn btn-outline btn-sm hide-sm" to="/register">Create account</Link></div>
      )}
    </header>
  );
}

export function useNow(interval = 1000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), interval); return () => clearInterval(t); }, [interval]);
  return now;
}

export function EmptyState({ icon, title, children }) {
  return (
    <div style={{ display: 'grid', placeItems: 'center', gap: 10, padding: '40px 16px', textAlign: 'center' }}>
      <div style={{ width: 52, height: 52, borderRadius: 16, display: 'grid', placeItems: 'center', background: 'var(--surface-2)', color: 'var(--text-2)' }}>{icon}</div>
      <div style={{ fontWeight: 650 }}>{title}</div>
      <div className="muted" style={{ maxWidth: 360 }}>{children}</div>
    </div>
  );
}
