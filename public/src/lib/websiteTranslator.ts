export type TranslationStatus = 'idle' | 'translating' | 'ready' | 'error';

type StatusCallback = (status: TranslationStatus) => void;

type TextRecord = {
  node: Text;
  original: string;
  prefix: string;
  suffix: string;
  translated: string;
};

type AttributeRecord = {
  element: Element;
  attribute: string;
  original: string;
  translated: string;
};

const TRANSLATE_API = 'https://translate.googleapis.com/translate_a/single';
const TRANSLATABLE_ATTRIBUTES = ['placeholder', 'title', 'aria-label', 'alt'] as const;
const SKIP_SELECTOR = [
  '[data-no-translate]',
  '.font-mono',
  'script',
  'style',
  'noscript',
  'textarea',
  'input',
  'select',
  'option',
  'svg',
  'code',
  'pre',
].join(', ');

const translationCache = new Map<string, string>();
const textRecords = new WeakMap<Text, TextRecord>();
const attributeRecords = new WeakMap<Element, Map<string, AttributeRecord>>();

function cacheKey(language: string, text: string) {
  return `${language}\u0000${text}`;
}

function shouldTranslate(text: string) {
  if (text.length < 2 || text.length > 1200) return false;
  if (!/\p{L}/u.test(text)) return false;
  if (/^[A-Z0-9_+\-./]{2,10}$/.test(text)) return false;
  if (/^[+()\d\s-]{7,}$/.test(text)) return false;
  if (/^[\s$€£¥₹₩₽₺₿]*\d[\d\s,.]*%?[\sA-Z]{0,4}$/i.test(text)) return false;
  if (/[^\s@]+@[^\s@]+\.[^\s@]+/.test(text)) return false;
  if (/^(?:https?:\/\/|www\.)/i.test(text)) return false;

  const digitCount = (text.match(/\d/g) || []).length;
  return digitCount / text.length < 0.35;
}

function splitWhitespace(value: string) {
  const trimmed = value.trim();
  const start = value.indexOf(trimmed);
  return {
    text: trimmed,
    prefix: value.slice(0, start),
    suffix: value.slice(start + trimmed.length),
  };
}

function extractTranslatedText(payload: unknown) {
  if (!Array.isArray(payload) || !Array.isArray(payload[0])) return '';
  return (payload[0] as unknown[])
    .map((segment) => (Array.isArray(segment) && typeof segment[0] === 'string' ? segment[0] : ''))
    .join('');
}

async function requestTranslation(text: string, language: string, signal: AbortSignal) {
  const params = new URLSearchParams({
    client: 'gtx',
    sl: 'en',
    tl: language,
    dt: 't',
    q: text,
  });
  const response = await fetch(`${TRANSLATE_API}?${params.toString()}`, {
    method: 'GET',
    signal,
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) throw new Error(`Translation service returned HTTP ${response.status}.`);
  return extractTranslatedText(await response.json());
}

async function translateBatch(items: string[], language: string, signal: AbortSignal) {
  const payload = items
    .map((item, index) => `__AGB_${index}__ ${item.replace(/\s+/g, ' ')}`)
    .join('\n');
  const translated = await requestTranslation(payload, language, signal);
  const found = new Map<number, string>();

  for (const line of translated.split('\n')) {
    const match = line.match(/^__AGB_(\d+)__\s?(.*)$/);
    if (match) found.set(Number(match[1]), match[2]);
  }

  if (found.size === items.length) {
    return new Map(items.map((item, index) => [item, found.get(index) ?? item]));
  }

  const results = new Map<string, string>();
  for (let index = 0; index < items.length; index += 1) {
    if (signal.aborted) throw new DOMException('Translation cancelled.', 'AbortError');
    const item = items[index];
    results.set(item, await requestTranslation(item, language, signal));
  }
  return results;
}

export class WebsiteTranslator {
  private language = 'en';
  private statusCallback: StatusCallback;
  private observer: MutationObserver | null = null;
  private scanTimer: number | null = null;
  private controller: AbortController | null = null;
  private generation = 0;
  private pending = new Set<string>();
  private allTextRecords = new Set<TextRecord>();
  private allAttributeRecords = new Set<AttributeRecord>();
  private runQueue: Promise<void> = Promise.resolve();

  constructor(statusCallback: StatusCallback) {
    this.statusCallback = statusCallback;
  }

  start(initialLanguage: string) {
    this.observer = new MutationObserver(() => this.scheduleScan());
    this.observer.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: [...TRANSLATABLE_ATTRIBUTES],
    });
    void this.setLanguage(initialLanguage);
  }

  destroy() {
    this.generation += 1;
    this.controller?.abort();
    this.observer?.disconnect();
    if (this.scanTimer !== null) window.clearTimeout(this.scanTimer);
    this.restoreOriginals();
  }

  async setLanguage(language: string) {
    const generation = ++this.generation;
    this.controller?.abort();
    this.language = language;
    this.restoreOriginals();

    if (language === 'en') {
      this.statusCallback('ready');
      return;
    }

    this.controller = new AbortController();
    this.scan();
    await this.requestRun(generation);
  }

  retry() {
    if (this.language === 'en') return;
    const generation = ++this.generation;
    this.controller?.abort();
    this.controller = new AbortController();
    this.pending.clear();
    this.scan();
    void this.requestRun(generation);
  }

  private scheduleScan() {
    if (this.scanTimer !== null) window.clearTimeout(this.scanTimer);
    this.scanTimer = window.setTimeout(() => {
      this.scanTimer = null;
      this.scan();
      if (this.language !== 'en' && this.pending.size > 0) {
        void this.requestRun(this.generation);
      }
    }, 220);
  }

  private scan() {
    if (this.language === 'en') return;

    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode: (node) => {
        if (!node.nodeValue?.trim()) return NodeFilter.FILTER_REJECT;
        const parent = node.parentElement;
        if (!parent || parent.closest(SKIP_SELECTOR)) return NodeFilter.FILTER_REJECT;
        return shouldTranslate(node.nodeValue.trim())
          ? NodeFilter.FILTER_ACCEPT
          : NodeFilter.FILTER_REJECT;
      },
    });

    let current = walker.nextNode();
    while (current) {
      const node = current as Text;
      const parts = splitWhitespace(node.nodeValue || '');
      let record = textRecords.get(node);

      if (!record) {
        record = {
          node,
          original: parts.text,
          prefix: parts.prefix,
          suffix: parts.suffix,
          translated: '',
        };
        textRecords.set(node, record);
        this.allTextRecords.add(record);
      } else if (parts.text !== record.original && parts.text !== record.translated) {
        record.original = parts.text;
        record.prefix = parts.prefix;
        record.suffix = parts.suffix;
        record.translated = '';
      }
      this.allTextRecords.add(record);

      if (parts.text === record.translated && record.translated) {
        current = walker.nextNode();
        continue;
      }

      const cached = translationCache.get(cacheKey(this.language, record.original));
      if (cached !== undefined) {
        record.translated = cached;
        node.nodeValue = `${record.prefix}${cached}${record.suffix}`;
      } else {
        this.pending.add(record.original);
      }
      current = walker.nextNode();
    }

    const attributeSelector = TRANSLATABLE_ATTRIBUTES.map((attribute) => `[${attribute}]`).join(', ');
    for (const element of document.body.querySelectorAll(attributeSelector)) {
      if (element.closest(SKIP_SELECTOR)) continue;
      let elementRecords = attributeRecords.get(element);
      if (!elementRecords) {
        elementRecords = new Map();
        attributeRecords.set(element, elementRecords);
      }

      for (const attribute of TRANSLATABLE_ATTRIBUTES) {
        const value = element.getAttribute(attribute);
        if (!value || !shouldTranslate(value)) continue;
        let record = elementRecords.get(attribute);

        if (!record) {
          record = { element, attribute, original: value, translated: '' };
          elementRecords.set(attribute, record);
          this.allAttributeRecords.add(record);
        } else if (value !== record.original && value !== record.translated) {
          record.original = value;
          record.translated = '';
        }
        this.allAttributeRecords.add(record);

        if (value === record.translated && record.translated) continue;
        const cached = translationCache.get(cacheKey(this.language, record.original));
        if (cached !== undefined) {
          record.translated = cached;
          element.setAttribute(attribute, cached);
        } else {
          this.pending.add(record.original);
        }
      }
    }
  }

  private requestRun(generation: number) {
    this.runQueue = this.runQueue
      .catch(() => undefined)
      .then(() => this.run(generation));
    return this.runQueue;
  }

  private async run(generation: number) {
    if (this.language === 'en' || generation !== this.generation) return;
    if (this.pending.size === 0) {
      this.statusCallback('ready');
      return;
    }

    this.statusCallback('translating');
    const signal = this.controller?.signal;

    try {
      while (this.pending.size > 0 && generation === this.generation) {
        const batch: string[] = [];
        let length = 0;
        for (const item of this.pending) {
          if (batch.length >= 18 || (length + item.length > 1400 && batch.length > 0)) break;
          batch.push(item);
          length += item.length;
        }
        batch.forEach((item) => this.pending.delete(item));
        if (!signal) throw new Error('Translation service is not available.');
        const results = await translateBatch(batch, this.language, signal);
        if (generation !== this.generation) return;

        for (const [original, translated] of results) {
          const key = cacheKey(this.language, original);
          translationCache.set(key, translated);
          if (translationCache.size > 2500) {
            const oldest = translationCache.keys().next().value;
            if (oldest !== undefined) translationCache.delete(oldest);
          }
        }
        this.applyTranslations(results);
      }

      if (generation === this.generation) this.statusCallback('ready');
    } catch (error) {
      if (generation !== this.generation) return;
      if (error instanceof DOMException && error.name === 'AbortError') return;
      console.warn('Website translation failed:', error);
      this.statusCallback('error');
    }
  }

  private applyTranslations(results: Map<string, string>) {
    for (const record of this.allTextRecords) {
      const translated = results.get(record.original);
      if (translated === undefined || !record.node.isConnected) continue;
      record.translated = translated;
      record.node.nodeValue = `${record.prefix}${translated}${record.suffix}`;
    }

    for (const record of this.allAttributeRecords) {
      const translated = results.get(record.original);
      if (translated === undefined || !record.element.isConnected) continue;
      record.translated = translated;
      record.element.setAttribute(record.attribute, translated);
    }
  }

  private restoreOriginals() {
    this.pending.clear();
    for (const record of this.allTextRecords) {
      if (record.node.isConnected) {
        record.node.nodeValue = `${record.prefix}${record.original}${record.suffix}`;
      }
    }
    for (const record of this.allAttributeRecords) {
      if (record.element.isConnected) {
        record.element.setAttribute(record.attribute, record.original);
      }
    }
  }
}
