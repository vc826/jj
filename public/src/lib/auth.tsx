import { createContext, useContext, useEffect, useState, ReactNode } from 'react';
import { supabase, Customer } from '@/lib/supabase';
import { simpleHash } from '@/lib/utils';
import { notifyEmail, emailResultMessage } from '@/lib/email';

type AuthContextType = {
  customer: Customer | null;
  loading: boolean;
  signIn: (email: string, password: string) => Promise<{ error: string | null }>;
  signOut: () => void;
  resetPassword: (email: string, newPassword: string) => Promise<{ error: string | null; notice?: string; eventKey?: string }>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<{ error: string | null; email?: string; eventKey?: string }>;
  updateProfilePicture: (url: string) => Promise<{ error: string | null; eventKey?: string }>;
};

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const STORAGE_KEY = 'agb_customer_id';

export function AuthProvider({ children }: { children: ReactNode }) {
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    const stored = localStorage.getItem(STORAGE_KEY);
    if (!stored) {
      setLoading(false);
      return;
    }

    (async () => {
      try {
        const { data, error } = await supabase
          .from('customers')
          .select('*')
          .eq('id', stored)
          .maybeSingle();
        if (cancelled) return;

        if (error) {
          setCustomer(null);
        } else if (!data || data.status !== 'active') {
          localStorage.removeItem(STORAGE_KEY);
          setCustomer(null);
        } else {
          setCustomer(data as Customer);
        }
      } catch {
        if (!cancelled) {
          setCustomer(null);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!customer?.id) return;
    let cancelled = false;

    const verifyActiveStatus = async () => {
      try {
        const { data, error } = await supabase
          .from('customers')
          .select('status')
          .eq('id', customer.id)
          .maybeSingle();
        if (cancelled || error) return;
        if (!data || data.status !== 'active') {
          setCustomer(null);
          localStorage.removeItem(STORAGE_KEY);
        }
      } catch {
        // Transient query/network failures must not erase the stored session.
      }
    };

    const statusTimer = window.setInterval(() => { void verifyActiveStatus(); }, 15_000);
    window.addEventListener('focus', verifyActiveStatus);
    void verifyActiveStatus();

    return () => {
      cancelled = true;
      window.clearInterval(statusTimer);
      window.removeEventListener('focus', verifyActiveStatus);
    };
  }, [customer?.id]);

  const signIn = async (email: string, password: string) => {
    const { data, error } = await supabase
      .from('customers')
      .select('*')
      .eq('email', email.toLowerCase())
      .maybeSingle();
    if (error) return { error: 'Unable to connect. Try again.' };
    if (!data) return { error: 'No account found with that email.' };
    if (data.password_hash !== simpleHash(password))
      return { error: 'Incorrect password.' };
    if (data.status === 'pending')
      return { error: 'Your account is pending admin approval. Please wait for an approval email.' };
    if (data.status !== 'active')
      return { error: 'Your account is frozen or suspended. Contact support.' };
    setCustomer(data as Customer);
    localStorage.setItem(STORAGE_KEY, data.id);
    return { error: null };
  };

  const signOut = () => {
    setCustomer(null);
    localStorage.removeItem(STORAGE_KEY);
  };

  const resetPassword = async (email: string, newPassword: string) => {
    const { data, error } = await supabase
      .from('customers')
      .select('*')
      .eq('email', email.toLowerCase())
      .maybeSingle();
    if (error) return { error: 'Unable to connect. Try again.' };
    if (!data) return { error: 'No account found with that email.' };
    if (data.status !== 'active') return { error: 'Your account is frozen or suspended. Contact support.' };
    const newHash = simpleHash(newPassword);
    if (data.password_hash === newHash) return { error: 'Choose a new password that differs from your current password.' };

    const { data: updated, error: updErr } = await supabase
      .from('customers')
      .update({ password_hash: newHash })
      .eq('id', data.id)
      .eq('password_hash', data.password_hash)
      .select('id,alert_version')
      .maybeSingle();
    if (updErr) return { error: 'Could not reset password. Try again.' };
    if (!updated) return { error: 'Password changed elsewhere. Sign in again and retry.' };
    const eventKey = `${data.id}:password-changed:${updated.alert_version}`;
    const alertResult = await notifyEmail(
      data.email,
      'Password Security Alert - Alliance Global Bank',
      'Your Alliance Global Bank account password has been changed successfully. If you did not make this change, please contact our support team immediately at contact@aglobalbank.com or call +1 (934) 203-2652.',
      eventKey,
    );
    return { error: null, notice: emailResultMessage(alertResult), eventKey };
  };

  const changePassword = async (currentPassword: string, newPassword: string) => {
    if (!customer) return { error: 'You must be signed in.' };
    const currentHash = simpleHash(currentPassword);
    if (customer.password_hash !== currentHash) return { error: 'Current password is incorrect.' };

    const newHash = simpleHash(newPassword);
    if (newHash === currentHash) return { error: 'Choose a new password that differs from your current password.' };
    const { data: updated, error } = await supabase
      .from('customers')
      .update({ password_hash: newHash })
      .eq('id', customer.id)
      .eq('password_hash', currentHash)
      .eq('status', 'active')
      .select('id,alert_version')
      .maybeSingle();
    if (error) return { error: error.message };
    if (!updated) return { error: 'The password changed elsewhere or the account is not active. Refresh and try again.' };

    setCustomer({ ...customer, password_hash: newHash, alert_version: updated.alert_version });
    return { error: null, email: customer.email, eventKey: `${customer.id}:password-changed:${updated.alert_version}` };
  };

  const updateProfilePicture = async (url: string) => {
    if (!customer) return { error: 'You must be signed in.' };
    if (customer.profile_picture === url) return { error: null };
    const { data: updated, error } = await supabase
      .from('customers')
      .update({ profile_picture: url })
      .eq('id', customer.id)
      .select('id,alert_version')
      .maybeSingle();
    if (error) return { error: error.message };
    if (!updated) return { error: 'The profile changed elsewhere. Refresh and try again.' };
    setCustomer({ ...customer, profile_picture: url, alert_version: updated.alert_version });
    return { error: null, eventKey: `${customer.id}:profile-updated:${updated.alert_version}` };
  };

  return (
    <AuthContext.Provider value={{ customer, loading, signIn, signOut, resetPassword, changePassword, updateProfilePicture }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
