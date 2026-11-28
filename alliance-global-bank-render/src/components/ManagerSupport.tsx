import { MessageSquare, ShieldCheck } from 'lucide-react';
import { openLiveChat } from '@/lib/liveChat';

export default function ManagerSupport() {
  return (
    <section aria-labelledby="manager-support-title" className="relative px-5 py-20 sm:py-24">
      <div className="pointer-events-none absolute inset-x-0 top-0 mx-auto h-72 max-w-4xl rounded-full bg-gold-500/8 blur-3xl" />

      <div className="relative mx-auto grid max-w-6xl gap-10 lg:grid-cols-[0.9fr_1.1fr] lg:items-center lg:gap-16">
        <div className="relative mx-auto w-full max-w-md lg:mx-0">
          <div className="absolute -inset-4 rounded-[2rem] bg-gold-400/10 blur-2xl" />
          <div className="relative overflow-hidden rounded-[2rem] border border-white/10 bg-ink-900 shadow-3d-lg">
            <img
              src="/images/relationship-manager-office.jpg"
              alt="Relationship manager seated in his office"
              className="aspect-[4/5] w-full object-cover object-center"
              width="1400"
              height="2488"
              loading="lazy"
              data-no-translate
            />
            <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-ink-950 via-ink-950/75 to-transparent p-6 pt-20">
              <div className="flex items-center gap-3 text-sm font-medium text-white">
                <span className="flex h-10 w-10 items-center justify-center rounded-full bg-gold-400/15 text-gold-300">
                  <MessageSquare className="h-5 w-5" />
                </span>
                Relationship support
              </div>
            </div>
          </div>
        </div>

        <div>
          <div className="mb-5 inline-flex items-center gap-2 rounded-full border border-gold-400/20 bg-white/5 px-4 py-2 text-sm font-medium text-gold-200">
            <ShieldCheck className="h-4 w-4 text-gold-400" />
            Dedicated support
          </div>
          <h2 id="manager-support-title" className="font-display text-3xl font-bold leading-tight text-white sm:text-4xl lg:text-5xl">
            Your relationship team, one message away.
          </h2>
          <p className="mt-6 max-w-xl text-lg leading-relaxed text-gray-400">
            Ask about accounts, cards, transfers, loans, or account security through live chat.
            Your message is saved, and replies come directly from our administration team.
          </p>

          <div className="mt-8 grid gap-3 text-sm text-gray-300 sm:grid-cols-2">
            {[
              'Accounts and payments',
              'Cards and loans',
              'Transfers and savings',
              'Security and account help',
            ].map((item) => (
              <div key={item} className="flex items-center gap-3 rounded-xl border border-white/5 bg-white/[0.03] px-4 py-3">
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-gold-400" />
                {item}
              </div>
            ))}
          </div>

          <button type="button" onClick={openLiveChat} className="btn-primary mt-8">
            <MessageSquare className="h-4 w-4" />
            Speak with your manager
          </button>
          <p className="mt-4 text-sm text-gray-500">Available to visitors and signed-in customers on any device.</p>
        </div>
      </div>
    </section>
  );
}
