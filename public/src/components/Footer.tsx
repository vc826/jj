import { Landmark, Mail, MapPin, Phone } from 'lucide-react';

export default function Footer() {
  const cols = [
    {
      title: 'Product',
      links: [
        { label: 'Accounts', href: '#accounts' },
        { label: 'Cards', href: '#cards' },
        { label: 'Crypto', href: '#crypto' },
        { label: 'Loans', href: '#loans' },
        { label: 'Testimonials', href: '#testimonials' },
      ],
    },
    {
      title: 'Company',
      links: [
        { label: 'About', href: '#testimonials' },
        { label: 'Contact', href: '#contact' },
        { label: 'Support', href: 'mailto:contact@aglobalbank.com?subject=Support' },
      ],
    },
  ];

  const utilityLinks = [
    { Icon: Mail, href: 'mailto:contact@aglobalbank.com', label: 'Email support' },
    { Icon: Phone, href: 'tel:+19342032652', label: 'Call support' },
  ];

  return (
    <footer id="contact" className="relative scroll-mt-24 border-t border-white/5 pt-20 pb-10 px-5">
      <div className="max-w-7xl mx-auto">
        <div className="grid md:grid-cols-4 gap-10 mb-16">
          <div className="md:col-span-2">
            <div className="flex items-center gap-2.5 mb-4">
              <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-gold-300 to-gold-600 flex items-center justify-center shadow-glow-gold">
                <Landmark className="w-5 h-5 text-ink-950" strokeWidth={2.5} />
              </div>
              <div>
                <span className="font-display font-extrabold text-lg text-white">Alliance Global</span>
                <span className="block text-[10px] text-gold-400/80 tracking-[0.2em] uppercase -mt-1">Bank</span>
              </div>
            </div>
            <p className="text-gray-500 text-sm leading-relaxed max-w-xs mb-6">
              A polished digital banking experience for accounts, cards, savings,
              loans, and dedicated relationship support.
            </p>
            <address className="not-italic flex flex-col gap-3 mb-6 text-sm">
              <a
                href="https://www.google.com/maps/search/?api=1&query=New+Orleans%2C+LA"
                target="_blank"
                rel="noreferrer"
                className="flex items-start gap-3 text-gray-400 hover:text-gold-400 transition-colors"
              >
                <MapPin className="w-4 h-4 text-gold-400 shrink-0 mt-0.5" />
                <span>New Orleans, LA · Frankfurt, Germany · London, UK</span>
              </a>
              <a
                href="mailto:contact@aglobalbank.com"
                className="flex items-center gap-3 text-gray-400 hover:text-gold-400 transition-colors"
              >
                <Mail className="w-4 h-4 text-gold-400 shrink-0" />
                <span>contact@aglobalbank.com</span>
              </a>
              <a
                href="tel:+19342032652"
                className="flex items-center gap-3 text-gray-400 hover:text-gold-400 transition-colors"
              >
                <Phone className="w-4 h-4 text-gold-400 shrink-0" />
                <span>+1 (934) 203-2652</span>
              </a>
            </address>
            <div className="flex gap-3">
              {utilityLinks.map(({ Icon, href, label }) => (
                <a
                  key={label}
                  href={href}
                  aria-label={label}
                  className="w-10 h-10 rounded-xl glass flex items-center justify-center text-gray-400 hover:text-gold-400 hover:border-gold-400/20 transition-all"
                >
                  <Icon className="w-4 h-4" />
                </a>
              ))}
            </div>
          </div>

          {cols.map((col) => (
            <div key={col.title}>
              <h4 className="font-display font-semibold text-white mb-4">{col.title}</h4>
              <ul className="space-y-3">
                {col.links.map((link) => (
                  <li key={link.label}>
                    <a href={link.href} className="text-sm text-gray-500 hover:text-gold-400 transition-colors">
                      {link.label}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        <div className="pt-8 border-t border-white/5 flex items-center justify-between gap-4">
          <p className="text-xs text-gray-600">
            © 2026 Alliance Global Bank. All rights reserved.
          </p>
        </div>
      </div>
    </footer>
  );
}
