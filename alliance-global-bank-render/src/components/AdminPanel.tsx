import { useState, useEffect, useCallback } from 'react';
import { supabase, Customer, Account, Card, AccountApplication, Loan, Message, SecurityCode, AdminSettings } from '@/lib/supabase';
import { formatCurrency, formatDate, formatDateTime, simpleHash } from '@/lib/utils';
import AdminLogin from '@/components/AdminLogin';
import AdminLiveChatTab from '@/components/AdminLiveChatTab';
import { notifyAdmin, notifyEmail, retryPendingEmailAlerts, emailResultMessage } from '@/lib/email';
import { ADMIN_STORAGE, DEFAULT_ADMIN_PASSWORD } from '@/lib/admin';
import { signOutLiveChatAdmin } from '@/lib/liveChat';
import {
  Shield, LayoutDashboard, FileText, Users, MessageSquare, LogOut,
  Check, X, Eye, TrendingUp, Wallet, Clock, Search, KeyRound, Lock,
  Trash2, Ban, RefreshCw, Settings, CreditCard, Coins, Plus, Minus, Calendar, Headphones,
} from 'lucide-react';

type AdminTab = 'dashboard' | 'applications' | 'customers' | 'loans' | 'cards' | 'live_chat' | 'messages' | 'settings';

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'Please try again.';
}

async function sendSystemMessage(customerId: string, body: string): Promise<string | null> {
  try {
    const { error } = await supabase.from('messages').insert({
      customer_id: customerId,
      sender: 'admin',
      body,
      read: false,
    });
    return error?.message || null;
  } catch (error) {
    return getErrorMessage(error);
  }
}

export default function AdminPanel() {
  const [authed, setAuthed] = useState(false);
  const [liveChatToken, setLiveChatToken] = useState<string | null>(null);

  useEffect(() => {
    if (localStorage.getItem(ADMIN_STORAGE) === '1') setAuthed(true);
  }, []);

  const handleLogout = () => {
    void signOutLiveChatAdmin(liveChatToken);
    setLiveChatToken(null);
    setAuthed(false);
    localStorage.removeItem(ADMIN_STORAGE);
  };

  if (!authed) {
    return <AdminLogin onSuccess={(token) => { setLiveChatToken(token); setAuthed(true); }} />;
  }

  return (
    <AdminShell
      liveChatToken={liveChatToken}
      onLiveChatTokenChange={setLiveChatToken}
      onLogout={handleLogout}
    />
  );
}

function AdminShell({ onLogout, liveChatToken, onLiveChatTokenChange }: {
  onLogout: () => void;
  liveChatToken: string | null;
  onLiveChatTokenChange: (token: string | null) => void;
}) {
  const [tab, setTab] = useState<AdminTab>('dashboard');

  const navItems: { key: AdminTab; label: string; icon: typeof LayoutDashboard }[] = [
    { key: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { key: 'applications', label: 'Applications', icon: FileText },
    { key: 'customers', label: 'Customers', icon: Users },
    { key: 'loans', label: 'Loans', icon: Coins },
    { key: 'cards', label: 'Card Requests', icon: CreditCard },
    { key: 'live_chat', label: 'Live Chat', icon: Headphones },
    { key: 'messages', label: 'Messages', icon: MessageSquare },
    { key: 'settings', label: 'Settings', icon: Settings },
  ];

  return (
    <div className="min-h-screen bg-ink-950">
      <header className="glass border-b border-white/5 sticky top-0 z-40">
        <div className="max-w-7xl mx-auto px-5 py-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-gold-300 to-gold-600 flex items-center justify-center shadow-glow-gold">
              <Shield className="w-5 h-5 text-ink-950" strokeWidth={2} />
            </div>
            <div>
              <span className="font-display font-bold text-white">Alliance Global</span>
              <span className="text-[10px] text-gold-400/80 tracking-[0.2em] uppercase ml-2">Admin</span>
            </div>
          </div>
          <button onClick={onLogout} className="text-gray-400 hover:text-rose2-400 transition-colors p-2" title="Sign out">
            <LogOut className="w-5 h-5" />
          </button>
        </div>
      </header>

      <div className="max-w-7xl mx-auto px-5 py-8 grid lg:grid-cols-[220px_1fr] gap-8">
        <aside className="lg:sticky lg:top-24 h-fit">
          <nav className="glass-card p-3 flex lg:flex-col gap-1 overflow-x-auto scrollbar-hide">
            {navItems.map((item) => (
              <button
                key={item.key}
                onClick={() => setTab(item.key)}
                className={`flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-medium transition-all whitespace-nowrap ${
                  tab === item.key
                    ? 'bg-gold-400/15 text-gold-200 border border-gold-400/20'
                    : 'text-gray-400 hover:text-white hover:bg-white/5 border border-transparent'
                }`}
              >
                <item.icon className="w-4 h-4" />
                {item.label}
              </button>
            ))}
          </nav>
        </aside>

        <main>
          {tab === 'dashboard' && <AdminDashboardTab />}
          {tab === 'applications' && <ApplicationsTab />}
          {tab === 'customers' && <CustomersTab />}
          {tab === 'loans' && <LoansTabAdmin />}
          {tab === 'cards' && <CardRequestsTab />}
          {tab === 'live_chat' && <AdminLiveChatTab token={liveChatToken} onTokenChange={onLiveChatTokenChange} />}
          {tab === 'messages' && <AdminMessagesTab />}
          {tab === 'settings' && <SettingsTab />}
        </main>
      </div>
    </div>
  );
}

/* ---------- Dashboard ---------- */
function AdminDashboardTab() {
  const [stats, setStats] = useState({
    customers: 0, accounts: 0, pendingApps: 0, totalAssets: 0, pendingLoans: 0, pendingCards: 0,
  });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      setLoadError(null);
      try {
        const [
          { count: customers, error: customersError },
          { count: accounts, error: accountsError },
          { data: pendingApps, error: pendingAppsError },
          { data: accts, error: accountsDataError },
          { data: pendingLoans, error: pendingLoansError },
          { data: pendingCards, error: pendingCardsError },
        ] = await Promise.all([
          supabase.from('customers').select('*', { count: 'exact', head: true }),
          supabase.from('accounts').select('*', { count: 'exact', head: true }),
          supabase.from('account_applications').select('*').eq('status', 'pending'),
          supabase.from('accounts').select('balance'),
          supabase.from('loans').select('*').eq('status', 'pending'),
          supabase.from('cards').select('*').eq('status', 'pending'),
        ]);
        const statsError = customersError || accountsError || pendingAppsError || accountsDataError || pendingLoansError || pendingCardsError;
        if (statsError) throw statsError;
        if (customers === null || accounts === null || !pendingApps || !accts || !pendingLoans || !pendingCards) {
          throw new Error('One or more statistics queries returned incomplete data.');
        }
        const totalAssets = accts.reduce((s, a: { balance: number }) => s + Number(a.balance), 0);
        setStats({
          customers,
          accounts,
          pendingApps: pendingApps.length,
          totalAssets,
          pendingLoans: pendingLoans.length,
          pendingCards: pendingCards.length,
        });
      } catch (error) {
        setLoadError(getErrorMessage(error));
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="w-8 h-8 border-2 border-gold-400/30 border-t-gold-400 rounded-full animate-spin" />
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="space-y-6 animate-fade-in">
        <div>
          <h1 className="font-display font-extrabold text-2xl text-white">Dashboard</h1>
          <p className="text-gray-500 text-sm">Alliance Global Bank overview at a glance.</p>
        </div>
        <div role="alert" className="p-4 rounded-xl bg-rose2-500/10 border border-rose2-500/20 text-sm text-rose2-400">
          <p className="font-medium">Dashboard statistics could not be loaded because one or more queries failed.</p>
          <p className="mt-1 text-rose2-300">{loadError}</p>
        </div>
      </div>
    );
  }

  const cards = [
    { label: 'Total customers', value: stats.customers.toString(), icon: Users, color: 'text-gold-400' },
    { label: 'Total accounts', value: stats.accounts.toString(), icon: Wallet, color: 'text-emerald2-400' },
    { label: 'Assets under mgmt', value: formatCurrency(stats.totalAssets), icon: TrendingUp, color: 'text-gold-300' },
    { label: 'Pending applications', value: stats.pendingApps.toString(), icon: Clock, color: 'text-rose2-400' },
    { label: 'Pending loans', value: stats.pendingLoans.toString(), icon: Coins, color: 'text-emerald2-400' },
    { label: 'Pending card requests', value: stats.pendingCards.toString(), icon: CreditCard, color: 'text-gold-300' },
  ];

  return (
    <div className="space-y-6 animate-fade-in">
      <div>
        <h1 className="font-display font-extrabold text-2xl text-white">Dashboard</h1>
        <p className="text-gray-500 text-sm">Alliance Global Bank overview at a glance.</p>
      </div>
      <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {cards.map((c) => (
          <div key={c.label} className="glass-card p-5">
            <div className="flex items-center justify-between mb-3">
              <c.icon className={`w-6 h-6 ${c.color}`} />
            </div>
            <div className="font-display font-extrabold text-3xl text-white mb-1">{c.value}</div>
            <div className="text-sm text-gray-500">{c.label}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ---------- Applications ---------- */
function ApplicationsTab() {
  const [apps, setApps] = useState<AccountApplication[]>([]);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | 'pending' | 'approved' | 'rejected'>('all');
  const [documentApp, setDocumentApp] = useState<AccountApplication | null>(null);
  const [documentPassword, setDocumentPassword] = useState('');
  const [documentUrl, setDocumentUrl] = useState('');
  const [documentName, setDocumentName] = useState('');
  const [documentMime, setDocumentMime] = useState('');
  const [documentError, setDocumentError] = useState<string | null>(null);
  const [documentLoading, setDocumentLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      let q = supabase.from('account_applications').select('*').order('created_at', { ascending: false });
      if (filter !== 'all') q = q.eq('status', filter);
      const { data, error } = await q;
      if (error) throw error;
      setApps(data || []);
    } catch (error) {
      setApps([]);
      alert('Could not load applications: ' + getErrorMessage(error));
    } finally {
      setLoading(false);
    }
  }, [filter]);

  useEffect(() => { void load(); }, [load]);

  const openDocument = (app: AccountApplication) => {
    setDocumentApp(app);
    setDocumentPassword('');
    setDocumentUrl('');
    setDocumentName(app.identity_document_name || 'Identity document');
    setDocumentMime(app.identity_document_mime_type || '');
    setDocumentError(null);
    setDocumentLoading(false);
  };

  const closeDocument = () => {
    setDocumentApp(null);
    setDocumentPassword('');
    setDocumentUrl('');
    setDocumentError(null);
  };

  const viewIdentityDocument = async () => {
    if (!documentApp || !documentPassword || documentLoading) return;
    setDocumentLoading(true);
    setDocumentError(null);
    try {
      const { data, error } = await supabase.functions.invoke('get-identity-document', {
        body: { applicationId: documentApp.id, password: documentPassword },
      });
      if (error) throw new Error(error.message);
      if (data?.error) throw new Error(String(data.error));
      if (!data?.url) throw new Error('The secure document link was not returned.');
      setDocumentUrl(data.url);
      setDocumentPassword('');
    } catch (error) {
      setDocumentError(getErrorMessage(error));
    } finally {
      setDocumentLoading(false);
    }
  };

  const handleApprove = async (app: AccountApplication) => {
    if (actionLoading) return;
    setActionLoading(app.id);
    let approvedCustomerId = '';

    try {
      const { data, error: approveError } = await supabase.rpc('approve_account_application', {
        p_application_id: app.id,
      });
      if (approveError) throw approveError;
      approvedCustomerId = data?.customer_id || '';

      const msg = `Welcome to Alliance Global Bank! Your application has been approved. Your ${app.account_type} account is now active. A debit card has been issued to you. You can now sign in to your account.`;
      const messageError = approvedCustomerId ? await sendSystemMessage(approvedCustomerId, msg) : 'Customer ID was not returned.';
      const emailResult = await notifyEmail(app.email, 'Account Approved - Alliance Global Bank', msg, `${app.id}:application-approved`);
      const warnings = [
        messageError ? `system message failed: ${messageError}` : '',
        !emailResult.ok ? `confirmation email failed: ${emailResult.error}` : '',
      ].filter(Boolean);
      if (warnings.length) alert(`Application approved, but ${warnings.join('; ')}.`);
      await load();
    } catch (error) {
      alert(`Approval failed: ${getErrorMessage(error)}`);
    } finally {
      setActionLoading(null);
    }
  };

  const handleReject = async (app: AccountApplication) => {
    if (actionLoading) return;
    setActionLoading(app.id);
    try {
      const { data: rejected, error: rejectErr } = await supabase
        .from('account_applications')
        .update({ status: 'rejected' })
        .eq('id', app.id)
        .eq('status', 'pending')
        .select('id')
        .maybeSingle();
      if (rejectErr) throw rejectErr;
      if (!rejected) {
        alert('This application is no longer pending.');
        return;
      }

      const msg = `Your account application has been rejected. If you believe this is an error, please contact Alliance Global Bank support for assistance.`;
      const { data: cust, error: customerErr } = await supabase.from('customers').select('id').eq('email', app.email).maybeSingle();
      const messageError = cust ? await sendSystemMessage(cust.id, msg) : null;
      const emailResult = await notifyEmail(app.email, 'Application Update - Alliance Global Bank', msg, `${app.id}:application-rejected`);
      const warnings = [
        customerErr ? `customer lookup failed: ${customerErr.message}` : '',
        messageError ? `system message failed: ${messageError}` : '',
        !emailResult.ok ? `email failed: ${emailResult.error}` : '',
      ].filter(Boolean);
      if (warnings.length) alert(`Application rejected, but ${warnings.join('; ')}.`);
    } catch (error) {
      alert('Could not reject application: ' + getErrorMessage(error));
    } finally {
      setActionLoading(null);
      await load();
    }
  };

  return (
    <div className="space-y-6 animate-fade-in">
      <div>
        <h1 className="font-display font-extrabold text-2xl text-white">Applications</h1>
        <p className="text-gray-500 text-sm">Review and process account applications.</p>
      </div>
      <div className="flex gap-2 flex-wrap">
        {(['all', 'pending', 'approved', 'rejected'] as const).map((f) => (
          <button key={f} onClick={() => setFilter(f)}
            className={`px-4 py-2 rounded-xl text-sm font-medium capitalize transition-all ${
              filter === f ? 'bg-gold-400/15 text-gold-200 border border-gold-400/20' : 'text-gray-400 hover:text-white border border-transparent'
            }`}>{f}</button>
        ))}
      </div>
      {loading ? (
        <div className="flex justify-center py-12"><div className="w-8 h-8 border-2 border-gold-400/30 border-t-gold-400 rounded-full animate-spin" /></div>
      ) : apps.length === 0 ? (
        <div className="glass-card p-12 text-center"><FileText className="w-12 h-12 text-gray-700 mx-auto mb-4" /><p className="text-gray-500">No applications found.</p></div>
      ) : (
        <div className="space-y-4">
          {apps.map((app) => (
            <div key={app.id} className="glass-card p-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex-1">
                  <div className="flex items-center gap-3 mb-2">
                    <span className="font-display font-bold text-lg text-white">{app.full_name}</span>
                    <span className={`chip ${
                      app.status === 'approved' ? 'bg-emerald2-500/15 text-emerald2-400' :
                      app.status === 'rejected' ? 'bg-rose2-500/15 text-rose2-400' : 'bg-gold-400/15 text-gold-300'
                    }`}>{app.status}</span>
                  </div>
                  <div className="text-sm text-gray-400">{app.email} · {app.phone}</div>
                  <div className="text-xs text-gray-600 mt-1">{app.account_type} · {formatCurrency(app.initial_deposit)} · {formatDate(app.created_at)}</div>
                  <div className="text-xs text-gray-600">{app.address}</div>
                  {app.identity_document_path && (
                    <button onClick={() => openDocument(app)} className="mt-3 inline-flex items-center gap-2 text-xs font-medium text-gold-300 hover:text-gold-200">
                      <Eye className="w-3.5 h-3.5" /> View attached ID
                    </button>
                  )}
                </div>
                {app.status === 'pending' && (
                  <div className="flex gap-2">
                    <button onClick={() => handleReject(app)} disabled={actionLoading === app.id} className="btn-danger text-sm py-2 px-3 disabled:opacity-50"><X className="w-4 h-4" /> Reject</button>
                    <button onClick={() => handleApprove(app)} disabled={actionLoading === app.id} className="btn-primary text-sm py-2 px-3 disabled:opacity-50"><Check className="w-4 h-4" /> Approve</button>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {documentApp && (
        <div className="fixed inset-0 z-[110] flex items-center justify-center p-4 animate-fade-in" onClick={closeDocument}>
          <div className="absolute inset-0 bg-ink-950/90 backdrop-blur-md" />
          <div className="relative glass-card p-6 w-full max-w-3xl max-h-[90vh] overflow-y-auto scrollbar-hide animate-slide-up" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between gap-4 mb-5">
              <div className="min-w-0">
                <h3 className="font-display font-bold text-xl text-white">Identity document</h3>
                <p className="text-sm text-gray-500 truncate">{documentApp.full_name} · {documentName}</p>
              </div>
              <button onClick={closeDocument} className="text-gray-400 hover:text-white" aria-label="Close identity document"><X className="w-5 h-5" /></button>
            </div>
            {!documentUrl ? (
              <div className="space-y-4">
                <p className="text-sm text-gray-400">Enter your admin password to open a private, two-minute preview link.</p>
                <input
                  type="password"
                  value={documentPassword}
                  onChange={(e) => setDocumentPassword(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') void viewIdentityDocument(); }}
                  placeholder="Admin password"
                  className="input-field"
                  autoFocus
                />
                {documentError && <div className="p-3 rounded-xl bg-rose2-500/10 border border-rose2-500/20 text-sm text-rose2-400">{documentError}</div>}
                <button onClick={viewIdentityDocument} disabled={!documentPassword || documentLoading} className="btn-primary w-full disabled:opacity-40">
                  <Eye className="w-4 h-4" /> {documentLoading ? 'Opening securely…' : 'View document'}
                </button>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="rounded-xl overflow-hidden bg-black/40 border border-white/10 min-h-[320px] flex items-center justify-center">
                  {documentMime === 'application/pdf' ? (
                    <iframe src={documentUrl} title={documentName} className="w-full h-[65vh]" />
                  ) : (
                    <img src={documentUrl} alt={`Identity document for ${documentApp.full_name}`} className="max-w-full max-h-[65vh] object-contain" />
                  )}
                </div>
                <div className="flex items-center justify-between gap-3 text-xs text-gray-500">
                  <span>This private link expires automatically after two minutes.</span>
                  <a href={documentUrl} target="_blank" rel="noreferrer" className="text-gold-300 hover:text-gold-200">Open in new tab</a>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------- Customers (with credit/debit) ---------- */
function CustomersTab() {
  const [customers, setCustomers] = useState<(Customer & { accounts?: Account[]; cards?: Card[] })[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [actionLoading, setActionLoading] = useState<string | null>(null);

  // credit/debit modal state
  const [showTxModal, setShowTxModal] = useState(false);
  const [txAccount, setTxAccount] = useState<Account | null>(null);
  const [txType, setTxType] = useState<'credit' | 'debit'>('credit');
  const [txAmount, setTxAmount] = useState('');
  const [txDesc, setTxDesc] = useState('');
  const [txDate, setTxDate] = useState('');
  const [txTime, setTxTime] = useState('');
  const [txLoading, setTxLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data: custs, error } = await supabase.from('customers').select('*').order('created_at', { ascending: false });
      if (error) throw error;
      const enriched = await Promise.all(
        (custs || []).map(async (c) => {
          const [{ data: accts, error: accountsError }, { data: crds, error: cardsError }] = await Promise.all([
            supabase.from('accounts').select('*').eq('customer_id', c.id),
            supabase.from('cards').select('*').eq('customer_id', c.id),
          ]);
          if (accountsError) throw accountsError;
          if (cardsError) throw cardsError;
          return { ...c, accounts: accts || [], cards: crds || [] };
        })
      );
      setCustomers(enriched);
    } catch (error) {
      setCustomers([]);
      alert('Could not load customers: ' + getErrorMessage(error));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const filtered = customers.filter((c) =>
    c.full_name.toLowerCase().includes(search.toLowerCase()) ||
    c.email.toLowerCase().includes(search.toLowerCase())
  );

  const handleSuspend = async (cust: Customer) => {
    if (actionLoading) return;
    setActionLoading(cust.id);
    try {
      const { data: updated, error } = await supabase
        .from('customers')
        .update({ status: 'frozen' })
        .eq('id', cust.id)
        .eq('status', cust.status)
        .select('id,alert_version')
        .maybeSingle();
      if (error) throw error;
      if (!updated) throw new Error('The customer status changed. Refresh and try again.');

      const msg = 'Your account has been suspended by Alliance Global Bank administration. Please contact support for more information.';
      const messageError = await sendSystemMessage(cust.id, msg);
      const emailResult = await notifyEmail(cust.email, 'Account Suspended - Alliance Global Bank', msg, `${cust.id}:status:frozen:${updated.alert_version}`);
      setCustomers((p) => p.map((c) => c.id === cust.id ? { ...c, status: 'frozen', alert_version: updated.alert_version } : c));
      const warnings = [
        messageError ? `system message failed: ${messageError}` : '',
        !emailResult.ok ? `email failed: ${emailResult.error}` : '',
      ].filter(Boolean);
      if (warnings.length) alert(`Account suspended, but ${warnings.join('; ')}.`);
    } catch (error) {
      alert('Could not suspend account: ' + getErrorMessage(error));
    } finally {
      setActionLoading(null);
    }
  };

  const handleReactivate = async (cust: Customer) => {
    if (actionLoading) return;
    setActionLoading(cust.id);
    try {
      const { data: updated, error } = await supabase
        .from('customers')
        .update({ status: 'active' })
        .eq('id', cust.id)
        .eq('status', cust.status)
        .select('id,alert_version')
        .maybeSingle();
      if (error) throw error;
      if (!updated) throw new Error('The customer status changed. Refresh and try again.');

      const msg = 'Your account has been reactivated. You now have full access to your Alliance Global Bank services.';
      const messageError = await sendSystemMessage(cust.id, msg);
      const emailResult = await notifyEmail(cust.email, 'Account Reactivated - Alliance Global Bank', msg, `${cust.id}:status:active:${updated.alert_version}`);
      setCustomers((p) => p.map((c) => c.id === cust.id ? { ...c, status: 'active', alert_version: updated.alert_version } : c));
      const warnings = [
        messageError ? `system message failed: ${messageError}` : '',
        !emailResult.ok ? `email failed: ${emailResult.error}` : '',
      ].filter(Boolean);
      if (warnings.length) alert(`Account reactivated, but ${warnings.join('; ')}.`);
    } catch (error) {
      alert('Could not reactivate account: ' + getErrorMessage(error));
    } finally {
      setActionLoading(null);
    }
  };

  const handleDelete = async (cust: Customer) => {
    if (actionLoading) return;
    if (!confirm(`Delete ${cust.full_name}? This will permanently remove the customer and all associated accounts, cards, and transactions.`)) return;
    setActionLoading(cust.id);
    try {
      const { data: deleted, error } = await supabase
        .from('customers')
        .delete()
        .eq('id', cust.id)
        .select('id')
        .maybeSingle();
      if (error) throw error;
      if (!deleted) throw new Error('The customer no longer exists.');

      const msg = 'Your Alliance Global Bank account has been permanently closed. Contact support if this was unexpected.';
      const emailResult = await notifyEmail(cust.email, 'Account Closed - Alliance Global Bank', msg, `${cust.id}:account-closed`);
      setCustomers((p) => p.filter((c) => c.id !== cust.id));
      setSelected(null);
      if (!emailResult.ok) alert(`Account deleted, but email failed: ${emailResult.error}`);
    } catch (error) {
      alert('Could not delete customer: ' + getErrorMessage(error));
    } finally {
      setActionLoading(null);
    }
  };

  const openTxModal = (account: Account, type: 'credit' | 'debit') => {
    setTxAccount(account);
    setTxType(type);
    setTxAmount('');
    setTxDesc('');
    const now = new Date();
    setTxDate(now.toISOString().slice(0, 10));
    setTxTime(now.toTimeString().slice(0, 5));
    setShowTxModal(true);
  };

  const handleTxSubmit = async () => {
    if (txLoading || !txAccount) return;
    const parsedAmount = Number.parseFloat(txAmount);
    const amt = Math.round(parsedAmount * 100) / 100;
    if (!Number.isFinite(amt) || amt <= 0) { alert('Enter a valid amount.'); return; }
    if (!txDate || !txTime || Number.isNaN(Date.parse(`${txDate}T${txTime}:00`))) {
      alert('Enter a valid date and time.');
      return;
    }

    const currentBalance = Number(txAccount.balance);
    if (!Number.isFinite(currentBalance)) {
      alert('Could not read the account balance. Refresh and try again.');
      return;
    }
    if (txType === 'debit' && amt > currentBalance) {
      alert(`Insufficient funds. Available balance: ${formatCurrency(currentBalance)}.`);
      return;
    }

    const cust = customers.find((c) => c.accounts?.some((a) => a.id === txAccount.id));
    const customTimestamp = `${txDate}T${txTime}:00`;
    setTxLoading(true);

    try {
      const { data: adjustment, error: transactionError } = await supabase.rpc('admin_adjust_balance', {
        p_account_id: txAccount.id,
        p_amount: txType === 'credit' ? amt : -amt,
        p_description: txDesc || (txType === 'credit' ? 'Admin credit' : 'Admin debit'),
        p_created_at: new Date(customTimestamp).toISOString(),
      });
      if (transactionError) throw transactionError;

      if (cust) {
        const action = txType === 'credit' ? 'credited to' : 'debited from';
        const msg = `${formatCurrency(amt)} has been ${action} your account (•••• ${txAccount.account_number.slice(-4)}). Description: ${txDesc || 'N/A'}. Date: ${formatDateTime(customTimestamp)}`;
        const messageError = await sendSystemMessage(cust.id, msg);
        const emailResult = await notifyEmail(cust.email, `${txType === 'credit' ? 'Credit' : 'Debit'} Alert - Alliance Global Bank`, msg, adjustment?.transaction_id);
        const warnings = [
          messageError ? `system message failed: ${messageError}` : '',
          !emailResult.ok ? `email failed: ${emailResult.error}` : '',
        ].filter(Boolean);
        if (warnings.length) alert(`Transaction saved, but ${warnings.join('; ')}.`);
      }

      setShowTxModal(false);
      await load();
    } catch (error) {
      alert('Could not complete transaction: ' + getErrorMessage(error));
    } finally {
      setTxLoading(false);
    }
  };

  if (loading) {
    return <div className="flex justify-center py-12"><div className="w-8 h-8 border-2 border-gold-400/30 border-t-gold-400 rounded-full animate-spin" /></div>;
  }

  return (
    <div className="space-y-6 animate-fade-in">
      <div>
        <h1 className="font-display font-extrabold text-2xl text-white">Customers</h1>
        <p className="text-gray-500 text-sm">Manage customer accounts — suspend, delete, credit or debit.</p>
      </div>
      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-600" />
        <input type="text" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by name or email…" className="input-field pl-10" />
      </div>
      {filtered.length === 0 ? (
        <div className="glass-card p-12 text-center"><Users className="w-12 h-12 text-gray-700 mx-auto mb-4" /><p className="text-gray-500">No customers found.</p></div>
      ) : (
        <div className="space-y-3">
          {filtered.map((c) => {
            const totalBalance = (c.accounts || []).reduce((s, a) => s + Number(a.balance), 0);
            const isExpanded = selected === c.id;
            const busy = actionLoading === c.id;
            return (
              <div key={c.id} className="glass-card overflow-hidden">
                <button onClick={() => setSelected(isExpanded ? null : c.id)}
                  className="w-full p-5 flex items-center justify-between text-left hover:bg-white/[0.02] transition-colors">
                  <div className="flex items-center gap-4">
                    <div className="w-11 h-11 rounded-full bg-gradient-to-br from-gold-400 to-gold-600 flex items-center justify-center font-display font-bold text-ink-950">{c.full_name[0]}</div>
                    <div>
                      <div className="font-display font-semibold text-white">{c.full_name}</div>
                      <div className="text-xs text-gray-500">{c.email}</div>
                    </div>
                  </div>
                  <div className="flex items-center gap-4">
                    <div className="text-right hidden sm:block">
                      <div className="font-display font-bold text-white">{formatCurrency(totalBalance)}</div>
                      <div className="text-xs text-gray-500">{c.accounts?.length || 0} accounts</div>
                    </div>
                    <span className={`chip ${c.status === 'active' ? 'bg-emerald2-500/15 text-emerald2-400' : 'bg-rose2-500/15 text-rose2-400'}`}>{c.status}</span>
                    <Eye className="w-4 h-4 text-gray-600" />
                  </div>
                </button>

                {isExpanded && (
                  <div className="border-t border-white/5 p-5 space-y-4 animate-fade-in">
                    <div>
                      <h4 className="label mb-2">Accounts</h4>
                      {c.accounts && c.accounts.length > 0 ? (
                        <div className="grid sm:grid-cols-2 gap-3">
                          {c.accounts.map((a) => (
                            <div key={a.id} className="p-3 rounded-xl bg-ink-900/60 border border-white/5">
                              <div className="text-xs text-gold-400 uppercase">{a.type}</div>
                              <div className="font-display font-bold text-white">{formatCurrency(Number(a.balance))}</div>
                              <div className="font-mono text-xs text-gray-500">•••• {a.account_number.slice(-4)}</div>
                              <div className="flex gap-2 mt-3">
                                <button onClick={() => openTxModal(a, 'credit')} className="flex items-center gap-1 text-xs font-medium px-2.5 py-1.5 rounded-lg bg-emerald2-500/10 text-emerald2-400 hover:bg-emerald2-500/20 transition-all">
                                  <Plus className="w-3 h-3" /> Credit
                                </button>
                                <button onClick={() => openTxModal(a, 'debit')} className="flex items-center gap-1 text-xs font-medium px-2.5 py-1.5 rounded-lg bg-rose2-500/10 text-rose2-400 hover:bg-rose2-500/20 transition-all">
                                  <Minus className="w-3 h-3" /> Debit
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : <p className="text-sm text-gray-500">No accounts.</p>}
                    </div>

                    <div>
                      <h4 className="label mb-2">Cards</h4>
                      {c.cards && c.cards.length > 0 ? (
                        <div className="flex flex-wrap gap-2">
                          {c.cards.map((card) => (
                            <span key={card.id} className={`chip ${card.status === 'pending' ? 'bg-gold-400/15 text-gold-300' : 'bg-ink-700 text-gray-300'}`}>
                              {card.type} · •••• {card.card_number_last4} · {card.status}
                            </span>
                          ))}
                        </div>
                      ) : <p className="text-sm text-gray-500">No cards.</p>}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-white/5">
                      <div className="text-xs text-gray-600">Joined {formatDate(c.created_at)}</div>
                      <div className="flex gap-2">
                        {c.status === 'active' ? (
                          <button onClick={() => handleSuspend(c)} disabled={busy}
                            className="flex items-center gap-1.5 text-sm font-medium px-3 py-2 rounded-xl bg-rose2-500/10 text-rose2-400 hover:bg-rose2-500/20 transition-all disabled:opacity-50">
                            <Ban className="w-4 h-4" /> Suspend
                          </button>
                        ) : (
                          <button onClick={() => handleReactivate(c)} disabled={busy}
                            className="flex items-center gap-1.5 text-sm font-medium px-3 py-2 rounded-xl bg-emerald2-500/10 text-emerald2-400 hover:bg-emerald2-500/20 transition-all disabled:opacity-50">
                            <RefreshCw className="w-4 h-4" /> Reactivate
                          </button>
                        )}
                        <button onClick={() => handleDelete(c)} disabled={busy}
                          className="flex items-center gap-1.5 text-sm font-medium px-3 py-2 rounded-xl bg-rose2-500/10 text-rose2-400 hover:bg-rose2-500/20 transition-all disabled:opacity-50">
                          {busy ? <div className="w-4 h-4 border-2 border-rose2-400/30 border-t-rose2-400 rounded-full animate-spin" /> : <Trash2 className="w-4 h-4" />} Delete
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Credit/Debit modal */}
      {showTxModal && txAccount && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 animate-fade-in" onClick={() => { if (!txLoading) setShowTxModal(false); }}>
          <div className="absolute inset-0 bg-ink-950/80 backdrop-blur-md" />
          <div className="relative glass-card p-6 w-full max-w-md animate-slide-up" onClick={(e) => e.stopPropagation()}>
            <h3 className="font-display font-bold text-xl text-white mb-1 capitalize">{txType} account</h3>
            <p className="text-sm text-gray-500 mb-5">Account •••• {txAccount.account_number.slice(-4)} · Current balance: {formatCurrency(Number(txAccount.balance))}</p>
            <div className="space-y-4">
              <div>
                <label className="label mb-1.5 block">Amount</label>
                <input type="number" min="0.01" step="0.01" value={txAmount} onChange={(e) => setTxAmount(e.target.value)} placeholder="0.00" className="input-field" />
              </div>
              <div>
                <label className="label mb-1.5 block">Description / Narration</label>
                <input type="text" value={txDesc} onChange={(e) => setTxDesc(e.target.value)} placeholder="e.g. Wire transfer received" className="input-field" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="label mb-1.5 block">Date</label>
                  <div className="relative">
                    <Calendar className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-600" />
                    <input type="date" value={txDate} onChange={(e) => setTxDate(e.target.value)} className="input-field pl-10" />
                  </div>
                </div>
                <div>
                  <label className="label mb-1.5 block">Time</label>
                  <input type="time" value={txTime} onChange={(e) => setTxTime(e.target.value)} className="input-field" />
                </div>
              </div>
              <div className="flex gap-3">
                <button onClick={() => setShowTxModal(false)} disabled={txLoading} className="btn-ghost flex-1 disabled:opacity-50">Cancel</button>
                <button onClick={handleTxSubmit} disabled={txLoading} className="btn-primary flex-1 disabled:opacity-50">
                  {txLoading ? 'Processing…' : `Confirm ${txType}`}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------- Loans Admin ---------- */
function LoansTabAdmin() {
  const [loans, setLoans] = useState<(Loan & { customer_name?: string; customer_email?: string })[]>([]);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | 'pending' | 'approved' | 'rejected' | 'active'>('all');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      let q = supabase.from('loans').select('*').order('created_at', { ascending: false });
      if (filter !== 'all') q = q.eq('status', filter);
      const { data, error } = await q;
      if (error) throw error;
      const enriched = await Promise.all(
        (data || []).map(async (loan) => {
          const { data: cust, error: customerErr } = await supabase.from('customers').select('full_name, email').eq('id', loan.customer_id).maybeSingle();
          if (customerErr) throw customerErr;
          return { ...loan, customer_name: cust?.full_name || 'Unknown', customer_email: cust?.email || '' };
        })
      );
      setLoans(enriched);
    } catch (error) {
      setLoans([]);
      alert('Could not load loans: ' + getErrorMessage(error));
    } finally {
      setLoading(false);
    }
  }, [filter]);

  useEffect(() => { void load(); }, [load]);

  const handleApprove = async (loan: Loan & { customer_name?: string; customer_email?: string }) => {
    if (actionLoading) return;
    setActionLoading(loan.id);

    try {
      const { error: approveError } = await supabase.rpc('approve_loan_application', {
        p_loan_id: loan.id,
      });
      if (approveError) throw approveError;

      const msg = `Your loan application for ${formatCurrency(Number(loan.amount))} has been approved! The funds have been credited to your account. Loan terms: ${loan.interest_rate}% APR over ${loan.term_months} months.`;
      const messageError = await sendSystemMessage(loan.customer_id, msg);
      const emailResult = loan.customer_email
        ? await notifyEmail(loan.customer_email, 'Loan Approved - Alliance Global Bank', msg, `${loan.id}:loan-approved`)
        : null;
      const warnings = [
        messageError ? `system message failed: ${messageError}` : '',
        emailResult && !emailResult.ok ? `email failed: ${emailResult.error}` : '',
      ].filter(Boolean);
      if (warnings.length) alert(`Loan approved and disbursed, but ${warnings.join('; ')}.`);
    } catch (error) {
      alert(`Could not approve loan: ${getErrorMessage(error)}`);
    } finally {
      setActionLoading(null);
      await load();
    }
  };

  const handleReject = async (loan: Loan & { customer_name?: string; customer_email?: string }) => {
    if (actionLoading) return;
    setActionLoading(loan.id);
    try {
      const { data: rejected, error } = await supabase
        .from('loans')
        .update({ status: 'rejected' })
        .eq('id', loan.id)
        .eq('status', 'pending')
        .select('id')
        .maybeSingle();
      if (error) throw error;
      if (!rejected) {
        alert('This loan is no longer pending.');
        return;
      }

      const msg = `Your loan application for ${formatCurrency(Number(loan.amount))} has been declined. Please contact Alliance Global Bank for more information.`;
      const messageError = await sendSystemMessage(loan.customer_id, msg);
      const emailResult = loan.customer_email
        ? await notifyEmail(loan.customer_email, 'Loan Update - Alliance Global Bank', msg, `${loan.id}:loan-rejected`)
        : null;
      const warnings = [
        messageError ? `system message failed: ${messageError}` : '',
        emailResult && !emailResult.ok ? `email failed: ${emailResult.error}` : '',
      ].filter(Boolean);
      if (warnings.length) alert(`Loan declined, but ${warnings.join('; ')}.`);
    } catch (error) {
      alert('Could not decline loan: ' + getErrorMessage(error));
    } finally {
      setActionLoading(null);
      await load();
    }
  };

  return (
    <div className="space-y-6 animate-fade-in">
      <div>
        <h1 className="font-display font-extrabold text-2xl text-white">Loans</h1>
        <p className="text-gray-500 text-sm">Approve or decline customer loan applications.</p>
      </div>
      <div className="flex gap-2 flex-wrap">
        {(['all', 'pending', 'approved', 'rejected', 'active'] as const).map((f) => (
          <button key={f} onClick={() => setFilter(f)}
            className={`px-4 py-2 rounded-xl text-sm font-medium capitalize transition-all ${
              filter === f ? 'bg-gold-400/15 text-gold-200 border border-gold-400/20' : 'text-gray-400 hover:text-white border border-transparent'
            }`}>{f}</button>
        ))}
      </div>
      {loading ? (
        <div className="flex justify-center py-12"><div className="w-8 h-8 border-2 border-gold-400/30 border-t-gold-400 rounded-full animate-spin" /></div>
      ) : loans.length === 0 ? (
        <div className="glass-card p-12 text-center"><Coins className="w-12 h-12 text-gray-700 mx-auto mb-4" /><p className="text-gray-500">No loans found.</p></div>
      ) : (
        <div className="space-y-4">
          {loans.map((loan) => (
            <div key={loan.id} className="glass-card p-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex-1">
                  <div className="flex items-center gap-3 mb-2">
                    <span className="font-display font-bold text-2xl text-white">{formatCurrency(Number(loan.amount))}</span>
                    <span className={`chip ${
                      loan.status === 'approved' || loan.status === 'active' ? 'bg-emerald2-500/15 text-emerald2-400' :
                      loan.status === 'rejected' ? 'bg-rose2-500/15 text-rose2-400' : 'bg-gold-400/15 text-gold-300'
                    }`}>{loan.status}</span>
                  </div>
                  <div className="text-sm text-gray-400">{loan.customer_name}</div>
                  <div className="text-xs text-gray-600 mt-1">{loan.interest_rate}% APR · {loan.term_months} months · Applied {formatDate(loan.created_at)}</div>
                </div>
                {loan.status === 'pending' && (
                  <div className="flex gap-2">
                    <button onClick={() => handleReject(loan)} disabled={actionLoading === loan.id} className="btn-danger text-sm py-2 px-3 disabled:opacity-50"><X className="w-4 h-4" /> Decline</button>
                    <button onClick={() => handleApprove(loan)} disabled={actionLoading === loan.id} className="btn-primary text-sm py-2 px-3 disabled:opacity-50"><Check className="w-4 h-4" /> Approve</button>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/* ---------- Card Requests Admin ---------- */
function CardRequestsTab() {
  const [cards, setCards] = useState<(Card & { customer_name?: string; customer_email?: string; account_number?: string })[]>([]);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | 'pending' | 'active' | 'blocked'>('pending');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      let q = supabase.from('cards').select('*').order('created_at', { ascending: false });
      if (filter !== 'all') q = q.eq('status', filter);
      const { data, error } = await q;
      if (error) throw error;
      const enriched = await Promise.all(
        (data || []).map(async (card) => {
          const { data: cust, error: customerErr } = await supabase.from('customers').select('full_name, email').eq('id', card.customer_id).maybeSingle();
          const { data: acct, error: accountErr } = await supabase.from('accounts').select('account_number').eq('id', card.account_id).maybeSingle();
          if (customerErr) throw customerErr;
          if (accountErr) throw accountErr;
          return { ...card, customer_name: cust?.full_name || 'Unknown', customer_email: cust?.email || '', account_number: acct?.account_number || '' };
        })
      );
      setCards(enriched);
    } catch (error) {
      setCards([]);
      alert('Could not load card requests: ' + getErrorMessage(error));
    } finally {
      setLoading(false);
    }
  }, [filter]);

  useEffect(() => { void load(); }, [load]);

  const handleApprove = async (card: Card & { customer_name?: string; customer_email?: string }) => {
    if (actionLoading) return;
    setActionLoading(card.id);
    try {
      const { data: approved, error } = await supabase
        .from('cards')
        .update({ status: 'active' })
        .eq('id', card.id)
        .eq('status', 'pending')
        .select('id')
        .maybeSingle();
      if (error) throw error;
      if (!approved) {
        alert('This card request is no longer pending.');
        return;
      }

      const msg = `Your ${card.type} card request has been approved! Your card (•••• ${card.card_number_last4}) is now active and ready for use.`;
      const messageError = await sendSystemMessage(card.customer_id, msg);
      const emailResult = card.customer_email
        ? await notifyEmail(card.customer_email, 'Card Approved - Alliance Global Bank', msg, `${card.id}:card-approved`)
        : null;
      const warnings = [
        messageError ? `system message failed: ${messageError}` : '',
        emailResult && !emailResult.ok ? `email failed: ${emailResult.error}` : '',
      ].filter(Boolean);
      if (warnings.length) alert(`Card approved, but ${warnings.join('; ')}.`);
    } catch (error) {
      alert('Could not approve card: ' + getErrorMessage(error));
    } finally {
      setActionLoading(null);
      await load();
    }
  };

  const handleDecline = async (card: Card & { customer_name?: string; customer_email?: string }) => {
    if (actionLoading) return;
    setActionLoading(card.id);
    try {
      const { data: deleted, error } = await supabase
        .from('cards')
        .delete()
        .eq('id', card.id)
        .eq('status', 'pending')
        .select('id')
        .maybeSingle();
      if (error) throw error;
      if (!deleted) {
        alert('This card request is no longer pending.');
        return;
      }

      const msg = `Your ${card.type} card request has been declined. Please contact Alliance Global Bank for more information.`;
      const messageError = await sendSystemMessage(card.customer_id, msg);
      const emailResult = card.customer_email
        ? await notifyEmail(card.customer_email, 'Card Update - Alliance Global Bank', msg, `${card.id}:card-declined`)
        : null;
      const warnings = [
        messageError ? `system message failed: ${messageError}` : '',
        emailResult && !emailResult.ok ? `email failed: ${emailResult.error}` : '',
      ].filter(Boolean);
      if (warnings.length) alert(`Card declined, but ${warnings.join('; ')}.`);
    } catch (error) {
      alert('Could not decline card: ' + getErrorMessage(error));
    } finally {
      setActionLoading(null);
      await load();
    }
  };

  return (
    <div className="space-y-6 animate-fade-in">
      <div>
        <h1 className="font-display font-extrabold text-2xl text-white">Card Requests</h1>
        <p className="text-gray-500 text-sm">Approve or decline customer card requests.</p>
      </div>
      <div className="flex gap-2 flex-wrap">
        {(['pending', 'active', 'blocked', 'all'] as const).map((f) => (
          <button key={f} onClick={() => setFilter(f)}
            className={`px-4 py-2 rounded-xl text-sm font-medium capitalize transition-all ${
              filter === f ? 'bg-gold-400/15 text-gold-200 border border-gold-400/20' : 'text-gray-400 hover:text-white border border-transparent'
            }`}>{f}</button>
        ))}
      </div>
      {loading ? (
        <div className="flex justify-center py-12"><div className="w-8 h-8 border-2 border-gold-400/30 border-t-gold-400 rounded-full animate-spin" /></div>
      ) : cards.length === 0 ? (
        <div className="glass-card p-12 text-center"><CreditCard className="w-12 h-12 text-gray-700 mx-auto mb-4" /><p className="text-gray-500">No card requests found.</p></div>
      ) : (
        <div className="space-y-4">
          {cards.map((card) => (
            <div key={card.id} className="glass-card p-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex-1">
                  <div className="flex items-center gap-3 mb-2">
                    <CreditCard className="w-5 h-5 text-gold-400" />
                    <span className="font-display font-bold text-lg text-white capitalize">{card.type} Card</span>
                    <span className={`chip ${card.status === 'active' ? 'bg-emerald2-500/15 text-emerald2-400' : card.status === 'blocked' ? 'bg-rose2-500/15 text-rose2-400' : 'bg-gold-400/15 text-gold-300'}`}>{card.status}</span>
                  </div>
                  <div className="text-sm text-gray-400">{card.customer_name}</div>
                  <div className="text-xs text-gray-600 mt-1">•••• {card.card_number_last4} · {card.card_holder} · Linked: •••• {card.account_number?.slice(-4) || '—'} · {formatDate(card.created_at)}</div>
                </div>
                {card.status === 'pending' && (
                  <div className="flex gap-2">
                    <button onClick={() => handleDecline(card)} disabled={actionLoading === card.id} className="btn-danger text-sm py-2 px-3 disabled:opacity-50"><X className="w-4 h-4" /> Decline</button>
                    <button onClick={() => handleApprove(card)} disabled={actionLoading === card.id} className="btn-primary text-sm py-2 px-3 disabled:opacity-50"><Check className="w-4 h-4" /> Approve</button>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/* ---------- Admin Messages ---------- */
function AdminMessagesTab() {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [selectedCust, setSelectedCust] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [body, setBody] = useState('');
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const { data, error } = await supabase.from('customers').select('*').order('full_name');
        if (error) throw error;
        setCustomers(data || []);
      } catch (error) {
        setCustomers([]);
        alert('Could not load customers: ' + getErrorMessage(error));
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  useEffect(() => {
    if (!selectedCust) return;
    (async () => {
      try {
        const { data, error } = await supabase.from('messages').select('*').eq('customer_id', selectedCust).order('created_at', { ascending: true });
        if (error) throw error;
        setMessages(data || []);
        const { error: readError } = await supabase.from('messages').update({ read: true }).eq('customer_id', selectedCust).eq('sender', 'customer');
        if (readError) alert('Could not mark messages as read: ' + readError.message);
      } catch (error) {
        setMessages([]);
        alert('Could not load messages: ' + getErrorMessage(error));
      }
    })();
  }, [selectedCust]);

  const handleSend = async () => {
    if (sending || !selectedCust || !body.trim()) return;
    const messageBody = body.trim();
    let sent = false;
    setSending(true);
    try {
      const { error } = await supabase.from('messages').insert({ customer_id: selectedCust, sender: 'admin', body: messageBody, read: false });
      if (error) throw error;
      sent = true;

      const cust = customers.find((c) => c.id === selectedCust);
      const emailResult = cust
        ? await notifyEmail(cust.email, 'New message from Alliance Global Bank', messageBody)
        : null;
      setBody('');
      const { data, error: reloadError } = await supabase.from('messages').select('*').eq('customer_id', selectedCust).order('created_at', { ascending: true });
      if (reloadError) throw reloadError;
      setMessages(data || []);
      if (emailResult && !emailResult.ok) alert(`Message sent, but email failed: ${emailResult.error}`);
    } catch (error) {
      alert(sent ? 'Message sent, but the conversation could not be refreshed.' : 'Could not send message: ' + getErrorMessage(error));
    } finally {
      setSending(false);
    }
  };

  if (loading) {
    return <div className="flex justify-center py-12"><div className="w-8 h-8 border-2 border-gold-400/30 border-t-gold-400 rounded-full animate-spin" /></div>;
  }

  return (
    <div className="space-y-6 animate-fade-in">
      <div>
        <h1 className="font-display font-extrabold text-2xl text-white">Messages</h1>
        <p className="text-gray-500 text-sm">Support conversations with customers.</p>
      </div>
      <div className="grid lg:grid-cols-[280px_1fr] gap-4 h-[60vh]">
        <div className="glass-card p-3 overflow-y-auto scrollbar-hide">
          {customers.length === 0 ? (
            <p className="text-sm text-gray-500 text-center py-8">No customers yet.</p>
          ) : (
            customers.map((c) => (
              <button key={c.id} onClick={() => setSelectedCust(c.id)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-left transition-all mb-1 ${
                  selectedCust === c.id ? 'bg-gold-400/15 border border-gold-400/20' : 'hover:bg-white/5 border border-transparent'
                }`}>
                <div className="w-8 h-8 rounded-full bg-gradient-to-br from-gold-400 to-gold-600 flex items-center justify-center font-display font-bold text-ink-950 text-sm">{c.full_name[0]}</div>
                <div className="min-w-0">
                  <div className="text-sm text-white font-medium truncate">{c.full_name}</div>
                  <div className="text-xs text-gray-500 truncate">{c.email}</div>
                </div>
              </button>
            ))
          )}
        </div>
        <div className="glass-card p-4 flex flex-col">
          {!selectedCust ? (
            <div className="flex-1 flex items-center justify-center">
              <div className="text-center"><MessageSquare className="w-10 h-10 text-gray-700 mx-auto mb-3" /><p className="text-gray-500 text-sm">Select a customer to view messages.</p></div>
            </div>
          ) : (
            <>
              <div className="flex-1 overflow-y-auto space-y-3 scrollbar-hide mb-3">
                {messages.length === 0 ? (
                  <p className="text-sm text-gray-500 text-center py-8">No messages yet.</p>
                ) : (
                  messages.map((msg) => (
                    <div key={msg.id} className={`flex ${msg.sender === 'admin' ? 'justify-end' : 'justify-start'}`}>
                      <div className={`max-w-[75%] px-4 py-2.5 rounded-2xl text-sm ${
                        msg.sender === 'admin' ? 'bg-gradient-to-br from-gold-400 to-gold-600 text-ink-950 rounded-br-sm' : 'bg-ink-700 text-white rounded-bl-sm'
                      }`}>
                        {msg.body}
                        <div className={`text-[10px] mt-1 ${msg.sender === 'admin' ? 'text-ink-950/60' : 'text-gray-500'}`}>{formatDate(msg.created_at)}</div>
                      </div>
                    </div>
                  ))
                )}
              </div>
              <div className="flex gap-2 border-t border-white/5 pt-3">
                <input type="text" value={body} disabled={sending} onChange={(e) => setBody(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void handleSend()} placeholder="Reply…" className="input-field flex-1 disabled:opacity-50" />
                <button onClick={handleSend} disabled={sending || !body.trim()} className="btn-primary px-4 disabled:opacity-50">{sending ? 'Sending…' : 'Send'}</button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/* ---------- Settings: Security Codes + Admin Password ---------- */
function SettingsTab() {
  const [settings, setSettings] = useState<AdminSettings | null>(null);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [curPw, setCurPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [confirmPw, setConfirmPw] = useState('');
  const [pwMsg, setPwMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [pwLoading, setPwLoading] = useState(false);
  const [codesEnabled, setCodesEnabled] = useState(false);
  const [toggleLoading, setToggleLoading] = useState(false);
  const [selectedCustId, setSelectedCustId] = useState<string | null>(null);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [existingCodes, setExistingCodes] = useState<SecurityCode[]>([]);
  const [codeSections, setCodeSections] = useState([
    { writeup: '', code_digits: '' }, { writeup: '', code_digits: '' }, { writeup: '', code_digits: '' }, { writeup: '', code_digits: '' },
  ]);
  const [codeLoading, setCodeLoading] = useState(false);
  const [codeMsg, setCodeMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [alertStats, setAlertStats] = useState({ queued: 0, sent: 0, failed: 0 });
  const [alertLoading, setAlertLoading] = useState(false);
  const [alertMsg, setAlertMsg] = useState<string | null>(null);

  const loadAlertStats = useCallback(async () => {
    const [queued, sent, failed] = await Promise.all([
      supabase.from('email_outbox').select('*', { count: 'exact', head: true }).in('status', ['pending', 'processing']),
      supabase.from('email_outbox').select('*', { count: 'exact', head: true }).eq('status', 'sent'),
      supabase.from('email_outbox').select('*', { count: 'exact', head: true }).eq('status', 'failed'),
    ]);
    const firstError = queued.error || sent.error || failed.error;
    if (firstError) {
      setAlertMsg('Alert queue unavailable: ' + firstError.message);
      return;
    }
    setAlertStats({ queued: queued.count || 0, sent: sent.count || 0, failed: failed.count || 0 });
  }, []);

  useEffect(() => {
    void loadAlertStats();
  }, [loadAlertStats]);

  const handleRetryAlerts = async () => {
    setAlertLoading(true);
    setAlertMsg(null);
    const result = await retryPendingEmailAlerts(true);
    const detail = result.error ? ` ${result.error}` : '';
    setAlertMsg(result.ok ? `${emailResultMessage(result)}${detail}` : `Alert retry needs attention.${detail}`);
    await loadAlertStats();
    setAlertLoading(false);
  };

  useEffect(() => {
    (async () => {
      try {
        const { data: s, error: adminSettingsError } = await supabase.from('admin_settings').select('*').eq('id', 1).maybeSingle();
        if (adminSettingsError) throw adminSettingsError;
        if (s) {
          const loaded = s as AdminSettings;
          setSettings(loaded);
          setCodesEnabled(loaded.security_codes_enabled);
        }
        const { data: custs, error: customersError } = await supabase.from('customers').select('*').order('full_name');
        if (customersError) throw customersError;
        setCustomers(custs || []);
      } catch (error) {
        setSettingsError('Could not load settings: ' + getErrorMessage(error));
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  useEffect(() => {
    if (!selectedCustId) { setExistingCodes([]); return; }
    (async () => {
      try {
        const { data, error } = await supabase.from('security_codes').select('*').eq('customer_id', selectedCustId).order('section_number', { ascending: true });
        if (error) throw error;
        const codes = (data || []) as SecurityCode[];
        setExistingCodes(codes);
        const sections = [1, 2, 3, 4].map((n) => {
          const existing = codes.find((c) => c.section_number === n);
          return { writeup: existing?.writeup || '', code_digits: existing?.code_digits || '' };
        });
        setCodeSections(sections);
        setCodeMsg(null);
      } catch (error) {
        setExistingCodes([]);
        setCodeMsg({ type: 'err', text: 'Could not load security codes: ' + getErrorMessage(error) });
      }
    })();
  }, [selectedCustId]);

  const handleToggleCodes = async () => {
    if (toggleLoading) return;
    setToggleLoading(true);
    const newVal = !codesEnabled;
    try {
      const query = supabase.from('admin_settings');
      const { data, error } = settings
        ? await query
            .update({ security_codes_enabled: newVal })
            .eq('id', 1)
            .select('*')
            .maybeSingle()
        : await query
            .insert({ id: 1, admin_password_hash: 'seed', security_codes_enabled: newVal })
            .select('*')
            .single();
      if (error) throw error;
      if (!data) throw new Error('Admin settings no longer exist. Refresh and try again.');

      const saved = data as AdminSettings;
      setSettings(saved);
      setCodesEnabled(saved.security_codes_enabled);
      setSettingsError(null);
      const alertResult = await notifyAdmin(
        'Security Code Setting Changed - Alliance Global Bank',
        `Transfer security codes were ${newVal ? 'enabled' : 'disabled'} in the admin portal.`,
      );
      if (!alertResult.ok) {
        alert(`Setting saved, but the admin alert failed: ${alertResult.error}`);
      }
    } catch (error) {
      alert('Could not update security code setting: ' + getErrorMessage(error));
    } finally {
      setToggleLoading(false);
    }
  };

  const handlePasswordChange = async () => {
    if (pwLoading) return;
    setPwMsg(null);
    if (!curPw || !newPw || !confirmPw) { setPwMsg({ type: 'err', text: 'Fill in all fields.' }); return; }
    if (newPw !== confirmPw) { setPwMsg({ type: 'err', text: 'New passwords do not match.' }); return; }
    if (newPw.length < 4) { setPwMsg({ type: 'err', text: 'Password must be at least 4 characters.' }); return; }
    setPwLoading(true);

    try {
      const { data, error: loadError } = await supabase.from('admin_settings').select('*').eq('id', 1).maybeSingle();
      if (loadError) throw loadError;
      const current = data as AdminSettings | null;
      const storedHash = current?.admin_password_hash;
      const usesDefaultPassword = !storedHash || storedHash === 'seed';
      if (usesDefaultPassword ? curPw !== DEFAULT_ADMIN_PASSWORD : storedHash !== simpleHash(curPw)) {
        setPwMsg({ type: 'err', text: 'Current password is incorrect.' });
        return;
      }

      const newHash = simpleHash(newPw);
      const query = supabase.from('admin_settings');
      const { data: saved, error: saveError } = current
        ? await query
            .update({ admin_password_hash: newHash })
            .eq('id', 1)
            .eq('admin_password_hash', storedHash)
            .select('id')
            .maybeSingle()
        : await query
            .insert({ id: 1, admin_password_hash: newHash, security_codes_enabled: false })
            .select('id')
            .single();
      if (saveError) throw saveError;
      if (!saved) throw new Error('Admin settings changed. Refresh and try again.');

      setSettings(current
        ? { ...current, admin_password_hash: newHash }
        : { id: 1, admin_password_hash: newHash, security_codes_enabled: false, updated_at: new Date().toISOString() });
      setSettingsError(null);
      setPwMsg({ type: 'ok', text: 'Admin password changed successfully.' });
      setCurPw(''); setNewPw(''); setConfirmPw('');

      const alertResult = await notifyAdmin(
        'Admin Password Changed - Alliance Global Bank',
        'The admin portal password was changed successfully. If this was not authorized, review admin access immediately.',
      );
      if (!alertResult.ok) {
        alert(`Password changed, but the admin alert failed: ${alertResult.error}`);
      }
    } catch (error) {
      setPwMsg({ type: 'err', text: 'Could not change password: ' + getErrorMessage(error) });
    } finally {
      setPwLoading(false);
    }
  };

  const handleSaveCodes = async () => {
    if (codeLoading || !selectedCustId) return;
    setCodeMsg(null);
    for (let i = 0; i < 4; i++) {
      if (!codeSections[i].writeup.trim()) { setCodeMsg({ type: 'err', text: `Section ${i + 1}: writeup is required.` }); return; }
      if (codeSections[i].code_digits.length !== 4 || !/^\d{4}$/.test(codeSections[i].code_digits)) {
        setCodeMsg({ type: 'err', text: `Section ${i + 1}: code must be exactly 4 digits.` }); return;
      }
    }
    setCodeLoading(true);
    const custId = selectedCustId;
    const custName = customers.find((c) => c.id === custId)?.full_name || 'your account';

    try {
      const { data: alertEventKey, error: saveError } = await supabase.rpc('save_security_codes', {
        p_customer_id: custId,
        p_sections: codeSections.map((section) => ({
          writeup: section.writeup.trim(),
          code_digits: section.code_digits,
        })),
      });
      if (saveError) throw saveError;
      if (!alertEventKey) throw new Error('Security codes were saved, but the alert reference was not returned.');

      const notification = 'Transfer security codes have been assigned to your account. You will need to enter the 4-digit codes when making transfers.';
      const messageError = await sendSystemMessage(custId, notification);
      const cust = customers.find((c) => c.id === custId);
      const emailResult = cust ? await notifyEmail(
        cust.email,
        'Security Codes Updated - Alliance Global Bank',
        'Your Alliance Global Bank transfer security codes have been updated by administration. If you did not expect this change, please contact support immediately at contact@aglobalbank.com or call +1 (934) 203-2652.',
        alertEventKey,
      ) : null;
      const warnings = [
        messageError ? `system message failed: ${messageError}` : '',
        emailResult && !emailResult.ok ? `email failed: ${emailResult.error}` : '',
      ].filter(Boolean);
      setCodeMsg(warnings.length
        ? { type: 'err', text: `Security codes saved for ${custName}, but ${warnings.join('; ')}.` }
        : { type: 'ok', text: `Security codes saved for ${custName}. The customer has been notified.` });
    } catch (error) {
      setCodeMsg({ type: 'err', text: getErrorMessage(error) });
    } finally {
      setCodeLoading(false);
    }
  };

  if (loading) {
    return <div className="flex justify-center py-12"><div className="w-8 h-8 border-2 border-gold-400/30 border-t-gold-400 rounded-full animate-spin" /></div>;
  }

  return (
    <div className="space-y-6 animate-fade-in">
      <div>
        <h1 className="font-display font-extrabold text-2xl text-white">Settings</h1>
        <p className="text-gray-500 text-sm">Admin password and transfer security codes.</p>
      </div>
      {settingsError && (
        <div className="p-3 rounded-xl bg-rose2-500/10 border border-rose2-500/20 text-sm text-rose2-400">{settingsError}</div>
      )}

      <div className="glass-card p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h3 className="font-display font-bold text-white">Email alert delivery</h3>
            <p className="text-sm text-gray-500 mt-1">Alerts are saved before sending and retried while the app is open. “Sent” means accepted by the email provider.</p>
          </div>
          <button onClick={handleRetryAlerts} disabled={alertLoading} className="btn-ghost text-sm py-2 disabled:opacity-50">
            <RefreshCw className="w-4 h-4" /> {alertLoading ? 'Processing…' : 'Retry queued and failed alerts'}
          </button>
        </div>
        <div className="grid grid-cols-3 gap-3 mt-5">
          <div className="rounded-xl bg-gold-400/10 border border-gold-400/20 p-4"><div className="text-2xl font-bold text-gold-300">{alertStats.queued}</div><div className="text-xs text-gray-500 mt-1">Queued / retrying</div></div>
          <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/20 p-4"><div className="text-2xl font-bold text-emerald-400">{alertStats.sent}</div><div className="text-xs text-gray-500 mt-1">Provider accepted</div></div>
          <div className="rounded-xl bg-rose2-500/10 border border-rose2-500/20 p-4"><div className="text-2xl font-bold text-rose2-400">{alertStats.failed}</div><div className="text-xs text-gray-500 mt-1">Needs attention</div></div>
        </div>
        {alertMsg && <p className="text-sm text-gray-400 mt-4">{alertMsg}</p>}
      </div>

      <div className="glass-card p-6">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-gold-400/15 flex items-center justify-center"><Shield className="w-5 h-5 text-gold-400" /></div>
            <div>
              <div className="font-display font-bold text-white">Transfer security codes</div>
              <div className="text-sm text-gray-500">When ON, customers with assigned codes must enter them to complete transfers.</div>
            </div>
          </div>
          <button onClick={handleToggleCodes} disabled={toggleLoading}
            className={`relative w-14 h-7 rounded-full transition-all duration-300 disabled:opacity-50 ${codesEnabled ? 'bg-emerald2-500' : 'bg-ink-700'}`}>
            <div className={`absolute top-0.5 w-6 h-6 rounded-full bg-white transition-all duration-300 ${codesEnabled ? 'left-7' : 'left-0.5'}`} />
          </button>
        </div>
      </div>

      <div className="glass-card p-6">
        <h3 className="font-display font-bold text-white mb-1">Assign security codes</h3>
        <p className="text-sm text-gray-500 mb-5">Select a customer and assign 4 sections. Each section has a writeup and a 4-digit code.</p>
        <div className="mb-5">
          <label className="label mb-1.5 block">Customer</label>
          <select value={selectedCustId || ''} onChange={(e) => setSelectedCustId(e.target.value)} className="input-field">
            <option value="">Select a customer…</option>
            {customers.map((c) => (<option key={c.id} value={c.id}>{c.full_name} — {c.email}</option>))}
          </select>
        </div>
        {selectedCustId && (
          <div className="space-y-4">
            {[1, 2, 3, 4].map((n) => {
              const idx = n - 1;
              return (
                <div key={n} className="p-4 rounded-xl bg-ink-900/60 border border-white/5">
                  <div className="flex items-center gap-2 mb-3">
                    <div className="w-7 h-7 rounded-lg bg-gold-400/20 flex items-center justify-center font-display font-bold text-gold-300 text-sm">{n}</div>
                    <span className="text-sm font-medium text-white">Section {n}</span>
                    {existingCodes.find((c) => c.section_number === n) && <span className="chip bg-emerald2-500/15 text-emerald2-400 text-[10px]">Assigned</span>}
                  </div>
                  <div className="grid sm:grid-cols-2 gap-3">
                    <div>
                      <label className="label mb-1.5 block">Writeup (word/phrase)</label>
                      <input type="text" value={codeSections[idx].writeup} onChange={(e) => setCodeSections((p) => p.map((s, i) => i === idx ? { ...s, writeup: e.target.value } : s))} placeholder="e.g. Security key word" className="input-field" />
                    </div>
                    <div>
                      <label className="label mb-1.5 block">4-digit code</label>
                      <input type="text" inputMode="numeric" maxLength={4} value={codeSections[idx].code_digits}
                        onChange={(e) => { const val = e.target.value.replace(/\D/g, '').slice(0, 4); setCodeSections((p) => p.map((s, i) => i === idx ? { ...s, code_digits: val } : s)); }}
                        placeholder="0000" className="input-field font-mono tracking-[0.5em] text-center" />
                    </div>
                  </div>
                </div>
              );
            })}
            {codeMsg && <div className={`p-3 rounded-xl text-sm ${codeMsg.type === 'ok' ? 'bg-emerald2-500/10 border border-emerald2-500/20 text-emerald2-400' : 'bg-rose2-500/10 border border-rose2-500/20 text-rose2-400'}`}>{codeMsg.text}</div>}
            <button onClick={handleSaveCodes} disabled={codeLoading} className="btn-primary disabled:opacity-50">{codeLoading ? 'Saving…' : 'Save security codes'}</button>
          </div>
        )}
      </div>

      <div className="glass-card p-6">
        <div className="flex items-center gap-3 mb-5">
          <div className="w-10 h-10 rounded-xl bg-gold-400/15 flex items-center justify-center"><KeyRound className="w-5 h-5 text-gold-400" /></div>
          <div>
            <div className="font-display font-bold text-white">Change admin password</div>
            <div className="text-sm text-gray-500">Update the password used to access this admin panel.</div>
          </div>
        </div>
        <div className="space-y-4 max-w-md">
          <div><label className="label mb-1.5 block">Current password</label><input type="password" value={curPw} onChange={(e) => setCurPw(e.target.value)} className="input-field" placeholder="Enter current password" /></div>
          <div><label className="label mb-1.5 block">New password</label><input type="password" value={newPw} onChange={(e) => setNewPw(e.target.value)} className="input-field" placeholder="Enter new password" /></div>
          <div><label className="label mb-1.5 block">Confirm new password</label><input type="password" value={confirmPw} onChange={(e) => setConfirmPw(e.target.value)} className="input-field" placeholder="Re-enter new password" /></div>
          {pwMsg && <div className={`p-3 rounded-xl text-sm ${pwMsg.type === 'ok' ? 'bg-emerald2-500/10 border border-emerald2-500/20 text-emerald2-400' : 'bg-rose2-500/10 border border-rose2-500/20 text-rose2-400'}`}>{pwMsg.text}</div>}
          <button onClick={handlePasswordChange} disabled={pwLoading} className="btn-primary disabled:opacity-50"><Lock className="w-4 h-4" /> {pwLoading ? 'Changing…' : 'Change password'}</button>
        </div>
      </div>
    </div>
  );
}
