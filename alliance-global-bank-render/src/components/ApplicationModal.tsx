import { useRef, useState } from 'react';
import { X, Check, ArrowRight, UploadCloud, FileCheck2, Wallet, PiggyBank, TrendingUp, Briefcase } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { simpleHash } from '@/lib/utils';
import { notifyAdmin, notifyEmail } from '@/lib/email';

type ApplicationModalProps = {
  onClose: () => void;
  onSuccess: () => void;
};

const ACCOUNT_TYPES = [
  { value: 'checking', label: 'Checking', description: 'Everyday spending, transfers, and bill payments.', icon: Wallet },
  { value: 'savings', label: 'Savings', description: 'Build reserves with tracked interest and savings goals.', icon: PiggyBank },
  { value: 'investment', label: 'Investment', description: 'Explore digital assets and long-term portfolio options.', icon: TrendingUp },
  { value: 'business', label: 'Business', description: 'Manage company payments and business cash flow.', icon: Briefcase },
];

const MAX_ID_SIZE = 5 * 1024 * 1024;
const ALLOWED_ID_TYPES = ['image/jpeg', 'image/png', 'application/pdf'];

const formatFileSize = (bytes: number) => `${Math.max(1, Math.round(bytes / 1024))} KB`;
const isValidEmail = (value: string) => value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);

export default function ApplicationModal({ onClose, onSuccess }: ApplicationModalProps) {
  const [step, setStep] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [idFile, setIdFile] = useState<File | null>(null);
  const [idError, setIdError] = useState<string | null>(null);
  const idInputRef = useRef<HTMLInputElement>(null);
  const successClosed = useRef(false);
  const [form, setForm] = useState({
    full_name: '',
    email: '',
    phone: '',
    address: '',
    account_type: 'checking',
    password: '',
  });

  const update = (k: string, v: string | number) =>
    setForm((p) => ({ ...p, [k]: v }));

  const handleIdFile = (file: File | undefined) => {
    setIdError(null);
    setError(null);
    if (!file) return;
    if (!ALLOWED_ID_TYPES.includes(file.type)) {
      setIdError('Choose a JPG, PNG, or PDF file.');
      setIdFile(null);
      if (idInputRef.current) idInputRef.current.value = '';
      return;
    }
    if (file.size === 0) {
      setIdError('The selected file is empty. Choose another document.');
      setIdFile(null);
      if (idInputRef.current) idInputRef.current.value = '';
      return;
    }
    if (file.size > MAX_ID_SIZE) {
      setIdError('The identity document must be 5 MB or smaller.');
      setIdFile(null);
      if (idInputRef.current) idInputRef.current.value = '';
      return;
    }
    setIdFile(file);
  };

  const clearIdFile = () => {
    setIdFile(null);
    setIdError(null);
    if (idInputRef.current) idInputRef.current.value = '';
  };

  const handleBasicContinue = () => {
    setError(null);
    if (form.full_name.trim().length < 2) return setError('Enter your full name.');
    if (!isValidEmail(form.email.trim())) return setError('Enter a valid email address.');
    if (form.phone.replace(/\D/g, '').length < 7) return setError('Enter a valid phone number.');
    setStep(2);
  };

  const handleDetailsContinue = () => {
    setError(null);
    if (form.address.trim().length < 10) return setError('Enter your complete address.');
    if (!idFile) return setError('Attach a passport, national ID, or driver’s license to continue.');
    setStep(3);
  };

  const handleClose = () => {
    if (loading) return;
    if (step !== 4) {
      onClose();
      return;
    }
    if (!successClosed.current) {
      successClosed.current = true;
      onSuccess();
    }
  };

  const handleSubmit = async () => {
    setError(null);
    if (loading) return;
    if (form.full_name.trim().length < 2 || !isValidEmail(form.email.trim()) || form.phone.replace(/\D/g, '').length < 7) {
      setError('Check your name, email address, and phone number.');
      setStep(1);
      return;
    }
    if (form.address.trim().length < 10) {
      setError('Enter your complete address.');
      setStep(2);
      return;
    }
    if (form.password.length < 6 || form.password.length > 128) {
      setError('Your password must be between 6 and 128 characters.');
      return;
    }
    if (!idFile) {
      setError('Attach a passport, national ID, or driver’s license to continue.');
      setStep(2);
      return;
    }
    setLoading(true);
    try {
      const email = form.email.trim().toLowerCase();

      // Check if email already exists as a customer
      const { data: existing, error: customerError } = await supabase
        .from('customers')
        .select('id')
        .eq('email', email)
        .maybeSingle();
      if (customerError) throw customerError;
      if (existing) {
        setError('An account with that email already exists. Please sign in instead.');
        return;
      }

      // Check if an application already exists
      const { data: existingApp, error: applicationError } = await supabase
        .from('account_applications')
        .select('id')
        .eq('email', email)
        .eq('status', 'pending')
        .maybeSingle();
      if (applicationError) throw applicationError;
      if (existingApp) {
        setError('An application with that email is already pending.');
        return;
      }

      const extension = idFile.type === 'application/pdf' ? 'pdf' : idFile.type === 'image/png' ? 'png' : 'jpg';
      const documentPath = `applications/${crypto.randomUUID()}.${extension}`;
      const { error: uploadError } = await supabase.storage
        .from('identity-documents')
        .upload(documentPath, idFile, {
          contentType: idFile.type,
          cacheControl: '3600',
          upsert: false,
        });
      if (uploadError) throw new Error(`Identity document upload failed: ${uploadError.message}`);

      const { data: insertedApplication, error: insError } = await supabase.from('account_applications').insert({
        full_name: form.full_name.trim(),
        email,
        phone: form.phone.trim(),
        address: form.address.trim(),
        account_type: form.account_type,
        initial_deposit: 0,
        status: 'pending',
        password_hash: simpleHash(form.password),
        identity_document_path: documentPath,
        identity_document_name: idFile.name,
        identity_document_mime_type: idFile.type,
        identity_document_size: idFile.size,
        identity_document_uploaded_at: new Date().toISOString(),
      }).select('id').single();
      if (insError || !insertedApplication?.id) {
        const { error: cleanupError } = await supabase.storage.from('identity-documents').remove([documentPath]);
        if (cleanupError) console.warn('Uploaded identity document could not be cleaned up:', cleanupError.message);
        if (insError?.code === '23505') {
          throw new Error('An application with that email is already pending. Please wait for a decision.');
        }
        throw insError || new Error('The application could not be saved. Please try again.');
      }

      const customerMessage = `Thank you for applying to Alliance Global Bank, ${form.full_name.trim()}. Your ${form.account_type} account application has been received and is pending review. We will email you once a decision has been made.`;
      const adminMessage = `A new ${form.account_type} account application was submitted by ${form.full_name.trim()} (${email}). Phone: ${form.phone.trim()}. Address: ${form.address.trim()}.`;
      const [customerEmail, adminEmail] = await Promise.all([
        notifyEmail(email, 'Application Received - Alliance Global Bank', customerMessage, `${insertedApplication.id}:application-received`),
        notifyAdmin('New Account Application - Alliance Global Bank', adminMessage, `${insertedApplication.id}:application-admin-alert`),
      ]);
      if (!customerEmail.ok || !adminEmail.ok) {
        setError('Your application was submitted. Email alert delivery needs attention.');
      }
      setStep(4);
      clearIdFile();
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : 'Something went wrong. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center p-4 animate-fade-in"
      onClick={handleClose}
    >
      <div className="absolute inset-0 bg-ink-950/80 backdrop-blur-md" />
      <div
        className="relative glass-card p-8 w-full max-w-lg max-h-[90vh] overflow-y-auto scrollbar-hide animate-slide-up"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          onClick={handleClose}
          className="absolute top-4 right-4 text-gray-500 hover:text-white transition-colors z-10"
        >
          <X className="w-5 h-5" />
        </button>

        {/* Progress dots */}
        {step < 4 && (
          <div className="flex items-center gap-2 mb-8">
            {[1, 2, 3].map((s) => (
              <div
                key={s}
                className={`h-1.5 rounded-full transition-all duration-300 ${
                  s <= step ? 'bg-gold-400 w-8' : 'bg-white/10 w-4'
                }`}
              />
            ))}
          </div>
        )}

        {step === 1 && (
          <div className="animate-fade-in">
            <h2 className="font-display font-extrabold text-2xl text-white mb-1">Open your account</h2>
            <p className="text-sm text-gray-500 mb-6">Let's start with the basics.</p>
            <div className="space-y-4">
              <div>
                <label className="label mb-1.5 block">Full name</label>
                <input
                  type="text"
                  value={form.full_name}
                  onChange={(e) => update('full_name', e.target.value)}
                  placeholder="Adrienne Hartley"
                  className="input-field"
                />
              </div>
              <div>
                <label className="label mb-1.5 block">Email</label>
                <input
                  type="email"
                  value={form.email}
                  onChange={(e) => update('email', e.target.value)}
                  placeholder="you@example.com"
                  className="input-field"
                />
              </div>
              <div>
                <label className="label mb-1.5 block">Phone</label>
                <input
                  type="tel"
                  value={form.phone}
                  onChange={(e) => update('phone', e.target.value)}
                  placeholder="+1 (555) 000-0000"
                  className="input-field"
                />
              </div>
              {error && (
                <div className="p-3 rounded-xl bg-rose2-500/10 border border-rose2-500/20 text-sm text-rose2-400">{error}</div>
              )}
              <button
                onClick={handleBasicContinue}
                disabled={!form.full_name.trim() || !form.email.trim() || !form.phone.trim()}
                className="btn-primary w-full disabled:opacity-40"
              >
                Continue <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="animate-fade-in">
            <h2 className="font-display font-extrabold text-2xl text-white mb-1">Account details</h2>
            <p className="text-sm text-gray-500 mb-6">Choose the account that fits your plans.</p>
            {error && (
              <div className="p-3 rounded-xl bg-rose2-500/10 border border-rose2-500/20 text-sm text-rose2-400 mb-4">{error}</div>
            )}
            <div className="space-y-4">
              <div>
                <label className="label mb-1.5 block">Address</label>
                <textarea
                  value={form.address}
                  onChange={(e) => update('address', e.target.value)}
                  placeholder="123 Main St, New York, NY 10001"
                  className="input-field min-h-[80px] resize-none"
                />
              </div>
              <div>
                <label className="label mb-1.5 block">Account type</label>
                <div className="grid sm:grid-cols-2 gap-2">
                  {ACCOUNT_TYPES.map((type) => {
                    const Icon = type.icon;
                    return (
                      <button
                        key={type.value}
                        onClick={() => update('account_type', type.value)}
                        className={`p-3 rounded-xl text-left transition-all border ${
                          form.account_type === type.value
                            ? 'bg-gold-400/20 border-gold-400/40 text-gold-200'
                            : 'bg-ink-900/60 border-white/10 text-gray-400 hover:text-white'
                        }`}
                      >
                        <div className="flex items-center gap-2 mb-1">
                          <Icon className="w-4 h-4" />
                          <span className="text-sm font-semibold">{type.label}</span>
                        </div>
                        <div className="text-xs opacity-70 leading-relaxed">{type.description}</div>
                      </button>
                    );
                  })}
                </div>
              </div>
              <div>
                <label className="label mb-1.5 block">Passport or photo ID</label>
                <input
                  ref={idInputRef}
                  type="file"
                  accept="image/jpeg,image/png,application/pdf"
                  onChange={(e) => handleIdFile(e.target.files?.[0])}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => idInputRef.current?.click()}
                  className="w-full rounded-xl border border-dashed border-gold-400/30 bg-gold-400/[0.04] px-4 py-5 text-center hover:border-gold-400/60 transition-colors"
                >
                  <UploadCloud className="w-7 h-7 text-gold-400 mx-auto mb-2" />
                  <span className="block text-sm font-medium text-white">
                    {idFile ? 'Choose a different document' : 'Upload passport, national ID, or driver’s license'}
                  </span>
                  <span className="block text-xs text-gray-500 mt-1">JPG, PNG, or PDF · Maximum 5 MB</span>
                </button>
                {idFile && (
                  <div className="mt-2 flex items-center gap-3 rounded-xl bg-emerald-500/10 border border-emerald-500/20 px-3 py-2.5">
                    <FileCheck2 className="w-5 h-5 text-emerald-400 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <div className="text-sm text-white truncate">{idFile.name}</div>
                      <div className="text-xs text-gray-500">{formatFileSize(idFile.size)} · Ready to upload securely</div>
                    </div>
                    <button type="button" onClick={clearIdFile} className="text-gray-400 hover:text-rose2-400" aria-label="Remove identity document">
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                )}
                <p className="text-xs text-gray-600 mt-2">Your document is stored privately and reviewed only during account verification.</p>
                {idError && <p className="text-xs text-rose2-400 mt-2">{idError}</p>}
              </div>
              <div className="flex gap-3">
                <button onClick={() => setStep(1)} className="btn-ghost flex-1">
                  Back
                </button>
                <button
                  onClick={handleDetailsContinue}
                  disabled={form.address.trim().length < 10 || !idFile}
                  className="btn-primary flex-1 disabled:opacity-40"
                >
                  Continue <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="animate-fade-in">
            <h2 className="font-display font-extrabold text-2xl text-white mb-1">Secure your account</h2>
            <p className="text-sm text-gray-500 mb-6">Create a password to access your account.</p>
            <div className="space-y-4">
              <div>
                <label className="label mb-1.5 block">Password</label>
                <input
                  type="password"
                  value={form.password}
                  maxLength={128}
                  onChange={(e) => update('password', e.target.value)}
                  placeholder="At least 6 characters"
                  className="input-field"
                />
              </div>
              {error && (
                <div className="p-3 rounded-xl bg-rose2-500/10 border border-rose2-500/20 text-sm text-rose2-400">
                  {error}
                </div>
              )}
              <div className="flex gap-3">
                <button onClick={() => setStep(2)} className="btn-ghost flex-1">
                  Back
                </button>
                <button
                  onClick={handleSubmit}
                  disabled={loading || form.password.length < 6}
                  className="btn-primary flex-1 disabled:opacity-40"
                >
                  {loading ? 'Submitting…' : 'Submit application'}
                </button>
              </div>
            </div>
          </div>
        )}

        {step === 4 && (
          <div className="animate-fade-in text-center py-6">
            <div className="w-16 h-16 rounded-full bg-emerald2-500/20 flex items-center justify-center mx-auto mb-5">
              <Check className="w-8 h-8 text-emerald2-400" />
            </div>
            <h2 className="font-display font-extrabold text-2xl text-white mb-2">Application received!</h2>
            <p className="text-gray-400 text-sm mb-6 max-w-sm mx-auto">
              Your application is now pending review by Alliance Global Bank
              administration. You will receive an email once your account is
              approved and ready to use.
            </p>
            {error && (
              <div className="p-3 rounded-xl bg-rose2-500/10 border border-rose2-500/20 text-sm text-rose2-400 mb-4">
                {error}
              </div>
            )}
            <button onClick={handleClose} className="btn-primary w-full">
              Close <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
