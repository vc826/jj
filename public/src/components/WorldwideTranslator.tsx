import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Check, ChevronDown, Globe2, Languages, Loader2, RotateCw, Search, X } from 'lucide-react';
import { WebsiteTranslator, type TranslationStatus } from '@/lib/websiteTranslator';

type Language = {
  code: string;
  name: string;
};

const LANGUAGE_STORAGE_KEY = 'agl_website_language';
const RTL_LANGUAGES = new Set(['ar', 'fa', 'he', 'iw', 'ur', 'ps', 'sd', 'ug', 'yi', 'dv']);

const FALLBACK_LANGUAGES: Language[] = [
  { code: 'en', name: 'English' },
  { code: 'ar', name: 'Arabic' },
  { code: 'bn', name: 'Bengali' },
  { code: 'zh-CN', name: 'Chinese (Simplified)' },
  { code: 'zh-TW', name: 'Chinese (Traditional)' },
  { code: 'cs', name: 'Czech' },
  { code: 'da', name: 'Danish' },
  { code: 'nl', name: 'Dutch' },
  { code: 'fi', name: 'Finnish' },
  { code: 'fr', name: 'French' },
  { code: 'de', name: 'German' },
  { code: 'el', name: 'Greek' },
  { code: 'gu', name: 'Gujarati' },
  { code: 'he', name: 'Hebrew' },
  { code: 'hi', name: 'Hindi' },
  { code: 'hu', name: 'Hungarian' },
  { code: 'id', name: 'Indonesian' },
  { code: 'it', name: 'Italian' },
  { code: 'ja', name: 'Japanese' },
  { code: 'kn', name: 'Kannada' },
  { code: 'ko', name: 'Korean' },
  { code: 'ms', name: 'Malay' },
  { code: 'ml', name: 'Malayalam' },
  { code: 'mr', name: 'Marathi' },
  { code: 'ne', name: 'Nepali' },
  { code: 'no', name: 'Norwegian' },
  { code: 'fa', name: 'Persian' },
  { code: 'pl', name: 'Polish' },
  { code: 'pt', name: 'Portuguese' },
  { code: 'pa', name: 'Punjabi' },
  { code: 'ro', name: 'Romanian' },
  { code: 'ru', name: 'Russian' },
  { code: 'es', name: 'Spanish' },
  { code: 'sw', name: 'Swahili' },
  { code: 'sv', name: 'Swedish' },
  { code: 'ta', name: 'Tamil' },
  { code: 'te', name: 'Telugu' },
  { code: 'th', name: 'Thai' },
  { code: 'tr', name: 'Turkish' },
  { code: 'uk', name: 'Ukrainian' },
  { code: 'ur', name: 'Urdu' },
  { code: 'vi', name: 'Vietnamese' },
];

function readSavedLanguage() {
  try {
    return window.localStorage.getItem(LANGUAGE_STORAGE_KEY) || 'en';
  } catch {
    return 'en';
  }
}

function applyDocumentLanguage(language: string) {
  document.documentElement.lang = language;
  document.documentElement.dir = RTL_LANGUAGES.has(language) ? 'rtl' : 'ltr';
}

async function loadLanguages(signal: AbortSignal): Promise<Language[]> {
  const response = await fetch('https://translate.googleapis.com/translate_a/l?client=gtx&sl=en&tl=fr', {
    signal,
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) throw new Error(`Language service returned HTTP ${response.status}.`);
  const payload = await response.json() as { sl?: Record<string, string> };
  if (!payload.sl || typeof payload.sl !== 'object') throw new Error('Language list was not available.');

  const languages = Object.entries(payload.sl)
    .filter(([code, name]) => code !== 'auto' && typeof name === 'string')
    .map(([code, name]) => ({ code, name }));

  if (!languages.some((language) => language.code === 'en')) {
    languages.unshift({ code: 'en', name: 'English' });
  }

  return languages.sort((a, b) => {
    if (a.code === 'en') return -1;
    if (b.code === 'en') return 1;
    return a.name.localeCompare(b.name);
  });
}

export default function WorldwideTranslator() {
  const [language, setLanguage] = useState(readSavedLanguage);
  const [languages, setLanguages] = useState<Language[]>(FALLBACK_LANGUAGES);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<TranslationStatus>('idle');
  const engineRef = useRef<WebsiteTranslator | null>(null);
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const initialLanguageRef = useRef(language);

  useEffect(() => {
    const engine = new WebsiteTranslator(setStatus);
    engineRef.current = engine;
    engine.start(initialLanguageRef.current);
    applyDocumentLanguage(initialLanguageRef.current);

    return () => {
      engine.destroy();
      engineRef.current = null;
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadLanguages(controller.signal)
      .then(setLanguages)
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') return;
        console.warn('Could not load the complete language list:', error);
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!open) return;
    searchRef.current?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    const onPointerDown = (event: PointerEvent) => {
      if (!wrapperRef.current?.contains(event.target as Node)) setOpen(false);
    };

    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, [open]);

  const filteredLanguages = useMemo(() => {
    const search = query.trim().toLowerCase();
    if (!search) return languages;
    return languages.filter((item) => item.name.toLowerCase().includes(search) || item.code.toLowerCase().includes(search));
  }, [languages, query]);

  const currentLanguage = languages.find((item) => item.code === language) || FALLBACK_LANGUAGES[0];

  const chooseLanguage = (code: string) => {
    setLanguage(code);
    setQuery('');
    setOpen(false);
    applyDocumentLanguage(code);
    try {
      window.localStorage.setItem(LANGUAGE_STORAGE_KEY, code);
    } catch {
      // The translator still works when browser storage is unavailable.
    }
    void engineRef.current?.setLanguage(code);
  };

  return (
    <div ref={wrapperRef} className="fixed bottom-5 left-5 z-[120]" data-no-translate translate="no">
      {open && (
        <div
          className="absolute bottom-full right-0 mb-3 w-[min(22rem,calc(100vw-2.5rem))] overflow-hidden rounded-2xl border border-white/10 bg-ink-900/95 shadow-3d-lg backdrop-blur-xl animate-fade-in"
          role="dialog"
          aria-label="Website language translator"
          dir="ltr"
        >
          <div className="flex items-start justify-between gap-4 border-b border-white/5 px-5 py-4">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gold-400/15 text-gold-300">
                <Globe2 className="h-5 w-5" />
              </div>
              <div>
                <h2 className="font-display text-sm font-bold text-white">Website language</h2>
                <p className="mt-0.5 text-xs text-gray-500">Translate the interface into your language</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="rounded-lg p-1.5 text-gray-500 transition-colors hover:bg-white/5 hover:text-white"
              aria-label="Close translator"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="px-4 pt-4">
            <label className="relative block">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
              <input
                ref={searchRef}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search languages"
                className="w-full rounded-xl border border-white/10 bg-ink-950/70 py-2.5 pl-9 pr-3 text-sm text-white outline-none transition-colors placeholder:text-gray-600 focus:border-gold-400/40"
              />
            </label>
          </div>

          <div className="mt-3 max-h-72 overflow-y-auto px-2 pb-2" role="listbox" aria-label="Available languages">
            {filteredLanguages.length > 0 ? (
              filteredLanguages.map((item) => {
                const selected = item.code === language;
                return (
                  <button
                    key={item.code}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    onClick={() => chooseLanguage(item.code)}
                    className={`flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left text-sm transition-colors ${
                      selected ? 'bg-gold-400/15 text-gold-200' : 'text-gray-300 hover:bg-white/5 hover:text-white'
                    }`}
                  >
                    <span className="truncate">{item.name}</span>
                    <span className="flex shrink-0 items-center gap-2">
                      <span className="font-mono text-[10px] uppercase text-gray-600">{item.code}</span>
                      {selected && <Check className="h-4 w-4 text-gold-300" />}
                    </span>
                  </button>
                );
              })
            ) : (
              <p className="px-3 py-8 text-center text-sm text-gray-500">No languages match your search.</p>
            )}
          </div>

          <div className="border-t border-white/5 bg-ink-950/40 px-5 py-3">
            {status === 'translating' && (
              <div className="flex items-center gap-2 text-xs text-gold-300">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Translating the page…
              </div>
            )}
            {status === 'error' && (
              <div className="flex items-center justify-between gap-3 text-xs text-rose2-400">
                <span className="flex items-center gap-2">
                  <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                  Translation is temporarily unavailable.
                </span>
                <button
                  type="button"
                  onClick={() => engineRef.current?.retry()}
                  className="flex shrink-0 items-center gap-1 rounded-lg bg-white/5 px-2 py-1 text-gray-300 hover:bg-white/10 hover:text-white"
                >
                  <RotateCw className="h-3 w-3" />
                  Retry
                </button>
              </div>
            )}
            {(status === 'ready' || status === 'idle') && (
              <p className="text-[11px] leading-relaxed text-gray-600">
                Automatic translation may contain errors. Powered by Google.
              </p>
            )}
          </div>
        </div>
      )}

      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="flex max-w-[calc(100vw-2.5rem)] items-center gap-2 rounded-full border border-gold-400/20 bg-ink-900/95 py-3 pl-3 pr-4 text-sm font-semibold text-white shadow-3d-lg backdrop-blur-xl transition-all hover:-translate-y-0.5 hover:border-gold-400/40"
        aria-expanded={open}
        aria-label={open ? 'Close website translator' : `Website translator. Current language: ${currentLanguage.name}`}
      >
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-gold-400/15 text-gold-300">
          <Languages className="h-4 w-4" />
        </span>
        <span className="truncate">{language === 'en' ? 'Translate' : currentLanguage.name}</span>
        {status === 'translating' && <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-gold-300" />}
        <ChevronDown className={`h-3.5 w-3.5 shrink-0 text-gray-500 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
    </div>
  );
}
