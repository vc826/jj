import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Quote, Star } from 'lucide-react';

const testimonials = [
  {
    name: 'Adrienne Hartley',
    role: 'Founder, Lumen Studio',
    quote: 'Alliance Global Bank brings my cards, savings, and international payments into one beautifully clear view. I spend less time on admin and more time growing my studio.',
  },
  {
    name: 'Marcus Chen',
    role: 'Software Engineer',
    quote: 'The lending process was refreshingly straightforward: clear terms, a simple application, and updates at every step. I always knew exactly where things stood.',
  },
  {
    name: 'Sofia Almeida',
    role: 'Creative Director',
    quote: 'Every detail feels considered, from the instant notifications to the card controls. Managing my money finally feels as intuitive as the rest of my digital life.',
  },
  {
    name: 'Daniel Okafor',
    role: 'Managing Director, Northline Collective',
    quote: 'Our finance team moved from spreadsheets to a single, reliable treasury view. Reconciliation is faster, approvals are easier to track, and month-end is far less stressful.',
  },
  {
    name: 'Priya Raman',
    role: 'Product Marketing Lead',
    quote: 'I travel constantly for work, and the multicurrency account keeps every trip simple. Exchange rates are clear before I confirm, with no surprises on my statement.',
  },
  {
    name: 'Julian Foster',
    role: 'Independent Architect',
    quote: 'Having a dedicated relationship manager who understands irregular project income has made a real difference. The guidance feels personal rather than scripted.',
  },
  {
    name: 'Elena Petrova',
    role: 'Operations Director, Verdant Goods',
    quote: 'We added Alliance Global Bank as our payments partner just before our busiest season. Settlement has been dependable, and our cash-flow reporting is much easier to follow.',
  },
  {
    name: 'Noah Williams',
    role: 'Senior Data Analyst',
    quote: 'The spending breakdowns helped me spot recurring charges I had forgotten about. Within a month, I had a clearer budget and a healthier savings habit.',
  },
  {
    name: 'Amara Diallo',
    role: 'Founder, Sora Wellness',
    quote: 'Opening our business account was remarkably smooth. The onboarding checklist was easy to follow, and support answered our questions without unnecessary jargon.',
  },
  {
    name: 'Theo Laurent',
    role: 'Restaurant Owner',
    quote: 'Fast payment alerts give me confidence during a busy service. I can check a transfer in seconds without interrupting the floor or waiting until closing time.',
  },
  {
    name: 'Isabel Navarro',
    role: 'Family Office Advisor',
    quote: 'The consolidated reporting gives our family a shared picture of cash flow and planned goals. It has made our annual reviews more focused and productive.',
  },
  {
    name: 'Kenji Sato',
    role: 'Senior Product Designer',
    quote: 'Security should never come at the expense of convenience. Alliance Global Bank handles both well, with strong verification that still feels quick on my phone.',
  },
  {
    name: 'Leila Haddad',
    role: 'Managing Partner, Atlas & Finch',
    quote: 'International supplier payments used to involve too many calls and emails. Now our team can review each transfer in one place and keep a clean audit trail.',
  },
  {
    name: 'Oliver Bennett',
    role: 'New Homeowner',
    quote: 'The mortgage journey felt transparent from the first conversation. I could compare options, understand the costs, and make decisions without feeling rushed.',
  },
  {
    name: 'Camila Torres',
    role: 'Freelance Photographer',
    quote: 'My income changes from month to month, so flexibility matters. Separate savings goals and a clear balance overview help me plan ahead with much more confidence.',
  },
];

export default function Testimonials() {
  const [cardsPerPage, setCardsPerPage] = useState(() => {
    if (typeof window === 'undefined') return 3;
    return window.innerWidth < 640 ? 1 : window.innerWidth < 1024 ? 2 : 3;
  });
  const [currentPage, setCurrentPage] = useState(0);
  const pageCount = Math.ceil(testimonials.length / cardsPerPage);
  const startIndex = currentPage * cardsPerPage;
  const visibleTestimonials = testimonials.slice(startIndex, startIndex + cardsPerPage);

  useEffect(() => {
    const updateCardsPerPage = () => {
      const nextCardsPerPage = window.innerWidth < 640 ? 1 : window.innerWidth < 1024 ? 2 : 3;
      setCardsPerPage(nextCardsPerPage);
      setCurrentPage((page) => Math.min(page, Math.ceil(testimonials.length / nextCardsPerPage) - 1));
    };

    updateCardsPerPage();
    window.addEventListener('resize', updateCardsPerPage);
    return () => window.removeEventListener('resize', updateCardsPerPage);
  }, []);

  const goToPreviousPage = () => {
    setCurrentPage((page) => (page - 1 + pageCount) % pageCount);
  };

  const goToNextPage = () => {
    setCurrentPage((page) => (page + 1) % pageCount);
  };

  return (
    <section
      id="testimonials"
      className="relative py-24 px-5 scroll-mt-24"
      aria-labelledby="testimonials-heading"
      aria-roledescription="carousel"
    >
      <div className="max-w-7xl mx-auto">
        <div className="text-center mb-16">
          <span className="text-gold-400 text-sm font-medium tracking-[0.2em] uppercase">Member perspectives</span>
          <h2
            id="testimonials-heading"
            className="font-display font-extrabold text-4xl md:text-5xl mt-3 mb-4"
          >
            <span className="text-gradient-white">Loved by </span>
            <span className="text-gradient-gold">members</span>
          </h2>
        </div>

        <div
          id="testimonial-cards"
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6"
        >
          {visibleTestimonials.map((t) => {
            const testimonialIndex = testimonials.indexOf(t) + 1;

            return (
              <div
                key={t.name}
                className="glass-card p-8 hover:border-gold-400/20 transition-all duration-500 flex flex-col"
                role="group"
                aria-roledescription="slide"
                aria-label={`${testimonialIndex} of ${testimonials.length}`}
              >
                <Quote className="w-8 h-8 text-gold-400/30 mb-4" aria-hidden="true" />
                <p className="text-gray-300 leading-relaxed mb-6">"{t.quote}"</p>
                <div className="flex items-center gap-1 mb-4" aria-label="5 out of 5 stars">
                  {[...Array(5)].map((_, i) => (
                    <Star key={i} className="w-4 h-4 text-gold-400 fill-gold-400" aria-hidden="true" />
                  ))}
                </div>
                <div className="flex items-center gap-3 mt-auto">
                  <div
                    className="w-10 h-10 rounded-full bg-gradient-to-br from-gold-400 to-gold-600 flex items-center justify-center font-display font-bold text-ink-950"
                    aria-hidden="true"
                  >
                    {t.name[0]}
                  </div>
                  <div>
                    <div className="font-display font-semibold text-white text-sm">{t.name}</div>
                    <div className="text-xs text-gray-500">{t.role}</div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        <div className="mt-10 flex flex-col items-center gap-6">
          <div className="flex flex-wrap justify-center gap-1" role="group" aria-label="Choose testimonial page">
            {Array.from({ length: pageCount }, (_, page) => (
              <button
                key={page}
                type="button"
                onClick={() => setCurrentPage(page)}
                className="grid h-11 w-8 place-items-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-400 focus-visible:ring-offset-2 focus-visible:ring-offset-ink-950"
                aria-label={`Go to testimonial page ${page + 1}`}
                aria-controls="testimonial-cards"
                aria-current={page === currentPage ? 'page' : undefined}
              >
                <span
                  className={`block h-2 rounded-full transition-all duration-300 ${
                    page === currentPage ? 'w-6 bg-gold-400' : 'w-2 bg-white/25 hover:bg-white/50'
                  }`}
                  aria-hidden="true"
                />
              </button>
            ))}
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={goToPreviousPage}
              className="inline-flex min-h-11 items-center gap-2 rounded-full border border-white/10 bg-white/5 px-5 text-sm font-medium text-white transition-colors hover:border-gold-400/30 hover:bg-gold-400/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-400 focus-visible:ring-offset-2 focus-visible:ring-offset-ink-950"
              aria-label="Show previous testimonials"
              aria-controls="testimonial-cards"
            >
              <ChevronLeft className="w-4 h-4" aria-hidden="true" />
              Previous
            </button>
            <button
              type="button"
              onClick={goToNextPage}
              className="inline-flex min-h-11 items-center gap-2 rounded-full border border-white/10 bg-white/5 px-5 text-sm font-medium text-white transition-colors hover:border-gold-400/30 hover:bg-gold-400/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-400 focus-visible:ring-offset-2 focus-visible:ring-offset-ink-950"
              aria-label="Show next testimonials"
              aria-controls="testimonial-cards"
            >
              Next
              <ChevronRight className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
          <p className="sr-only" aria-live="polite">
            Showing testimonials {startIndex + 1} through {Math.min(startIndex + cardsPerPage, testimonials.length)} of {testimonials.length}.
          </p>
        </div>

        {/* Stats bar */}
        <div className="glass-card mt-12 p-8 grid grid-cols-2 md:grid-cols-4 gap-6 text-center">
          {[
            { num: '15', label: 'Member perspectives' },
            { num: '10', label: 'Dashboard sections' },
            { num: '1', label: 'Unified account ledger' },
            { num: '24/7', label: 'Account access' },
          ].map((s) => (
            <div key={s.label}>
              <div className="font-display font-extrabold text-3xl text-gradient-gold mb-1">{s.num}</div>
              <div className="text-sm text-gray-500">{s.label}</div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
