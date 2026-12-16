import { useEffect, useState } from 'react';
import { fetchAuthSession, signOut } from 'aws-amplify/auth';
import { Hub } from 'aws-amplify/utils';
import { AuthContext } from './useAuth';
import { adminGroup, authConfigured } from './config';

export default function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(authConfigured);

  useEffect(() => {
    if (!authConfigured) return;

    let request = 0;

    async function syncSession() {
      const current = ++request;
      try {
        const { tokens } = await fetchAuthSession();
        if (current !== request) return;

        const claims = tokens?.idToken?.payload;
        const groups = tokens?.accessToken?.payload['cognito:groups'];
        setUser(typeof claims?.sub === 'string' && claims.sub ? {
          id: claims.sub,
          name: typeof claims.name === 'string' ? claims.name : '',
          email: typeof claims.email === 'string' ? claims.email : '',
          isAdmin: Boolean(adminGroup && Array.isArray(groups) && groups.includes(adminGroup))
        } : null);
      } catch {
        if (current === request) setUser(null);
      } finally {
        if (current === request) setLoading(false);
      }
    }

    const unsubscribe = Hub.listen('auth', ({ payload }) => {
      if (payload.event === 'signedOut') {
        request += 1;
        setUser(null);
        setLoading(false);
      } else if (payload.event === 'signedIn' || payload.event === 'tokenRefresh') {
        void syncSession();
      }
    });

    void syncSession();
    window.addEventListener('focus', syncSession);
    // Recheck expiry in an open tab. Amplify refreshes only when needed.
    const interval = window.setInterval(syncSession, 60_000);

    return () => {
      request += 1;
      unsubscribe();
      window.removeEventListener('focus', syncSession);
      window.clearInterval(interval);
    };
  }, []);

  return (
    <AuthContext.Provider value={{ user, loading, logout: signOut }}>
      {children}
    </AuthContext.Provider>
  );
}
