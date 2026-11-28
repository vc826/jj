import { useEffect, useState } from 'react';
import { useAuth } from '@/lib/auth';
import { supabase, type Card, type Loan, type Message } from '@/lib/supabase';
import { formatCurrency } from '@/lib/utils';
import { notifyAdmin, retryPendingEmailAlerts } from '@/lib/email';
import Navbar from '@/components/Navbar';
import Hero from '@/components/Hero';
import ManagerSupport from '@/components/ManagerSupport';
import Features from '@/components/Features';
import CardOffers from '@/components/CardOffers';
import CryptoShowcase from '@/components/CryptoShowcase';
import LoanCalculator from '@/components/LoanCalculator';
import Testimonials from '@/components/Testimonials';
import Footer from '@/components/Footer';
import AuthModal from '@/components/AuthModal';
import ApplicationModal from '@/components/ApplicationModal';
import CustomerDashboard from '@/components/CustomerDashboard';
import AdminPanel from '@/components/AdminPanel';

async function sendAdminActivityEmail(subject: string, customerId: string, details: string, eventKey: string) {
  let customerLabel = customerId;
  try {
    const { data, error } = await supabase
      .from('customers')
      .select('full_name, email')
      .eq('id', customerId)
      .maybeSingle();
    if (!error && data) customerLabel = `${data.full_name} (${data.email})`;
  } catch (error) {
    console.warn('Could not load customer for admin alert:', error);
  }
  await notifyAdmin(subject, `${details}\n\nCustomer: ${customerLabel}`, eventKey);
}

export default function App() {
  const { customer, loading } = useAuth();
  const [authModal, setAuthModal] = useState(false);
  const [showApply, setShowApply] = useState(false);

  useEffect(() => {
    void retryPendingEmailAlerts();
    const retryTimer = window.setInterval(() => { void retryPendingEmailAlerts(); }, 60_000);
    return () => window.clearInterval(retryTimer);
  }, []);

  useEffect(() => {
    const notified = new Set<string>();
    const notifyOnce = async (id: string, subject: string, customerId: string, details: string) => {
      if (notified.has(id)) return;
      notified.add(id);
      await sendAdminActivityEmail(subject, customerId, details, id);
    };

    const channel = supabase
      .channel('admin-activity-email-alerts')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'loans' }, (payload) => {
        const loan = payload.new as Loan;
        if (loan.status !== 'pending') return;
        void notifyOnce(
          loan.id,
          'New Loan Application - Alliance Global Bank',
          loan.customer_id,
          `A new loan application is pending review: ${formatCurrency(Number(loan.amount))} at ${loan.interest_rate}% APR for ${loan.term_months} months.`,
        );
      })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'cards' }, (payload) => {
        const card = payload.new as Card;
        if (card.status !== 'pending') return;
        void notifyOnce(
          card.id,
          'New Card Request - Alliance Global Bank',
          card.customer_id,
          `A new ${card.type} card request (•••• ${card.card_number_last4}) is pending review.`,
        );
      })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' }, (payload) => {
        const message = payload.new as Message;
        if (message.sender !== 'customer') return;
        void notifyOnce(
          message.id,
          'New Customer Message - Alliance Global Bank',
          message.customer_id,
          `A customer sent a new support message: ${message.body.slice(0, 1000)}`,
        );
      })
      .subscribe((status) => {
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          console.warn('Admin activity alerts are unavailable:', status);
        }
      });

    return () => { void supabase.removeChannel(channel); };
  }, []);

  if (typeof window !== 'undefined' && (window.location.pathname.startsWith('/admin') || window.location.hash.startsWith('#admin'))) {
    return <AdminPanel />;
  }

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-ink-950">
        <div className="w-12 h-12 rounded-full border-2 border-gold-500/30 border-t-gold-500 animate-spin" />
      </div>
    );
  }

  if (customer) {
    return <CustomerDashboard />;
  }

  return (
    <div className="min-h-screen bg-ink-950">
      <Navbar
        onSignIn={() => setAuthModal(true)}
        onApply={() => setShowApply(true)}
      />
      <main>
        <Hero
          onApply={() => setShowApply(true)}
          onSignIn={() => setAuthModal(true)}
        />
        <ManagerSupport />
        <Features />
        <CardOffers />
        <CryptoShowcase />
        <LoanCalculator />
        <Testimonials />
      </main>
      <Footer />

      {authModal && (
        <AuthModal
          onClose={() => setAuthModal(false)}
          onApply={() => { setAuthModal(false); setShowApply(true); }}
        />
      )}

      {showApply && (
        <ApplicationModal
          onClose={() => setShowApply(false)}
          onSuccess={() => {
            setShowApply(false);
            setAuthModal(true);
          }}
        />
      )}
    </div>
  );
}
