import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { supabase } from '@/db/supabase';
import { useAuth } from '@/contexts/AuthContext';
import PageMeta from '@/components/common/PageMeta';
import { noindexMetadata } from '@/lib/seo';
import { loginUrlFor, safeAppPath } from '@/lib/safe-return-path';

// Handles the OAuth redirect from Supabase (Google / Discord)
// URL pattern: /auth/callback#access_token=...
export default function AuthCallbackPage() {
  const navigate   = useNavigate();
  const [searchParams] = useSearchParams();
  const returnTo = safeAppPath(searchParams.get('next'));
  const { profile, loading, refreshProfile } = useAuth();
  const [done, setDone] = useState(false);

  useEffect(() => {
    // Exchange code/fragment for session â€” supabase-js does this automatically
    // on detectSessionInUrl (default true). We just need to wait for the
    // onAuthStateChange listener in AuthContext to fire, then redirect.
    const check = async () => {
      // Give the auth state listener a moment to settle
      const { data } = await supabase.auth.getSession();
      if (!data.session) {
        navigate(loginUrlFor(returnTo), { replace: true });
        return;
      }
      await refreshProfile();
      setDone(true);
    };
    void check();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!done || loading) return;
    if (returnTo) {
      navigate(returnTo, { replace: true });
      return;
    }
    if (!profile?.onboarded || !profile?.username) {
      navigate('/onboarding', { replace: true });
    } else {
      navigate('/', { replace: true });
    }
  }, [done, loading, profile, navigate, returnTo]);

  return (
    <div className="min-h-screen flex items-center justify-center" style={{ background: 'hsl(220,14%,4%)' }}>
      <PageMeta seo={noindexMetadata('Signing In', '/auth/callback')} />
      <div className="flex flex-col items-center gap-4">
        <div className="w-10 h-10 rounded-full border-2 border-white/20 border-t-white/70 animate-spin" />
        <p className="text-white/40 text-sm">Signing you inâ€¦</p>
      </div>
    </div>
  );
}
