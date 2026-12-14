import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, tokenStore } from './api.js';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!tokenStore.get()) { setReady(true); return; }
    api('/auth/me')
      .then(({ user }) => setUser(user))
      .catch(() => tokenStore.set(null))
      .finally(() => setReady(true));
  }, []);

  const accept = useCallback(({ token, user }) => { tokenStore.set(token); setUser(user); return user; }, []);

  const value = useMemo(() => ({
    user,
    ready,
    login: (email, password) => api('/auth/login', { method: 'POST', body: { email, password } }).then(accept),
    register: (name, email, password) => api('/auth/register', { method: 'POST', body: { name, email, password } }).then(accept),
    guest: (name) => api('/auth/guest', { method: 'POST', body: { name } }).then(accept),
    rename: (name) => api('/auth/me', { method: 'PATCH', body: { name } }).then(accept),
    logout: () => { tokenStore.set(null); setUser(null); },
  }), [user, ready, accept]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);
