import { useState } from 'react';
import { Shield } from 'lucide-react';
import { supabase, type AdminSettings } from '@/lib/supabase';
import { simpleHash } from '@/lib/utils';
import { ADMIN_STORAGE, ADMIN_USERNAME, DEFAULT_ADMIN_PASSWORD } from '@/lib/admin';
import { authenticateLiveChatAdmin } from '@/lib/liveChat';

export default function AdminLogin({ onSuccess }: { onSuccess: (liveChatToken: string | null) => void }) {
  const [username, setUsername] = useState('');
  const [pw, setPw] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    setErr(null);

    if (username !== ADMIN_USERNAME || !pw) {
      setErr('Incorrect username or password.');
      return;
    }

    setLoading(true);
    try {
      const { data, error: settingsError } = await supabase
        .from('admin_settings')
        .select('*')
        .eq('id', 1)
        .maybeSingle();
      if (settingsError) throw settingsError;

      const settings = data as AdminSettings | null;
      const storedHash = settings?.admin_password_hash;
      const inputHash = simpleHash(pw);
      const usesDefaultPassword = !storedHash || storedHash === 'seed';

      if (usesDefaultPassword && !DEFAULT_ADMIN_PASSWORD) {
        setErr('Admin access is not configured. Set the initial admin password first.');
        return;
      }

      if (usesDefaultPassword ? pw !== DEFAULT_ADMIN_PASSWORD : storedHash !== inputHash) {
        setErr('Incorrect username or password.');
        return;
      }

      if (usesDefaultPassword) {
        const query = supabase.from('admin_settings');
        const { data: saved, error: saveError } = settings
          ? await query
              .update({ admin_password_hash: inputHash })
              .eq('id', 1)
              .eq('admin_password_hash', 'seed')
              .select('id')
              .maybeSingle()
          : await query
              .insert({ id: 1, admin_password_hash: inputHash, security_codes_enabled: false })
              .select('id')
              .maybeSingle();

        if (saveError) throw saveError;
        if (!saved) {
          setErr('Admin settings changed while signing in. Please try again.');
          return;
        }
      }

      let liveChatToken: string | null = null;
      try {
        liveChatToken = await authenticateLiveChatAdmin(inputHash);
      } catch (chatAuthError) {
        console.warn('Live chat inbox authentication is unavailable:', chatAuthError);
      }

      localStorage.setItem(ADMIN_STORAGE, '1');
      onSuccess(liveChatToken);
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Unable to sign in. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-5 bg-ink-950">
      <div className="absolute inset-0 bg-grid opacity-30" />
      <div className="absolute top-1/3 left-1/2 -translate-x-1/2 w-96 h-96 rounded-full bg-gold-500/10 blur-3xl" />
      <div className="relative glass-card p-8 w-full max-w-sm animate-slide-up">
        <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-gold-300 to-gold-600 flex items-center justify-center shadow-glow-gold mx-auto mb-5">
          <Shield className="w-7 h-7 text-ink-950" strokeWidth={2} />
        </div>
        <h1 className="font-display font-extrabold text-2xl text-white text-center mb-1">Admin Portal</h1>
        <p className="text-sm text-gray-500 text-center mb-6">Alliance Global Bank — Staff access only</p>
        <form onSubmit={handleLogin} className="space-y-4">
          <div>
            <label className="label mb-1.5 block">Username</label>
            <input
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="Enter admin username"
              className="input-field"
              autoFocus
            />
          </div>
          <div>
            <label className="label mb-1.5 block">Password</label>
            <input
              type="password"
              value={pw}
              onChange={(e) => setPw(e.target.value)}
              placeholder="Enter admin password"
              className="input-field"
            />
          </div>
          {err && (
            <div className="p-3 rounded-xl bg-rose2-500/10 border border-rose2-500/20 text-sm text-rose2-400">{err}</div>
          )}
          <button type="submit" disabled={loading} className="btn-primary w-full disabled:opacity-50">
            {loading ? 'Signing in…' : 'Sign in to admin'}
          </button>
        </form>
      </div>
    </div>
  );
}
