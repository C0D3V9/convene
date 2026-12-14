import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Logo } from '../components/ui.jsx';
import { useAuth } from '../lib/auth.jsx';

export default function AuthPage({ mode }) {
  const auth = useAuth();
  const nav = useNavigate();
  const [params] = useSearchParams();
  const next = params.get('next') || '/';
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const isLogin = mode === 'login';
  const upd = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function submit(e) {
    e.preventDefault();
    setError(''); setBusy(true);
    try {
      if (isLogin) await auth.login(form.email, form.password);
      else await auth.register(form.name, form.email, form.password);
      nav(next, { replace: true });
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  }

  return (
    <div className="auth-wrap">
      <div className="auth-card card">
        <Logo />
        <div>
          <h1 style={{ fontSize: 26 }}>{isLogin ? 'Welcome back' : 'Create your account'}</h1>
          <p className="muted" style={{ marginTop: 6 }}>{isLogin ? 'Sign in to host meetings and keep your dashboards.' : 'Host meetings, see attendance summaries and save dashboards.'}</p>
        </div>
        <form className="stack" onSubmit={submit} noValidate>
          {!isLogin && (
            <label className="field"><span>Full name</span><input className="input" autoComplete="name" value={form.name} onChange={upd('name')} required minLength={2} /></label>
          )}
          <label className="field"><span>Email</span><input className="input" type="email" autoComplete="email" value={form.email} onChange={upd('email')} required /></label>
          <label className="field"><span>Password</span><input className="input" type="password" autoComplete={isLogin ? 'current-password' : 'new-password'} value={form.password} onChange={upd('password')} required minLength={8} placeholder={isLogin ? '' : 'At least 8 characters'} /></label>
          {error && <div className="form-error" role="alert">{error}</div>}
          <button className="btn btn-primary btn-lg btn-block" disabled={busy}>{busy ? <span className="spinner" /> : isLogin ? 'Sign in' : 'Create account'}</button>
        </form>
        <p className="muted" style={{ textAlign: 'center' }}>
          {isLogin ? <>New to Convene? <Link to={`/register?next=${encodeURIComponent(next)}`}>Create an account</Link></> : <>Already have an account? <Link to={`/login?next=${encodeURIComponent(next)}`}>Sign in</Link></>}
        </p>
        {next.startsWith('/m/') && <p className="faint" style={{ textAlign: 'center', fontSize: 13 }}>Just joining? <Link to={next}>Continue as a guest</Link></p>}
      </div>
    </div>
  );
}
