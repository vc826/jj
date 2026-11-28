import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { Headphones, MessageSquare, Send, ShieldCheck, X } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { formatDateTime } from '@/lib/utils';
import {
  getStoredVisitorToken,
  liveChatErrorMessage,
  OPEN_LIVE_CHAT_EVENT,
  storeVisitorToken,
  type LiveChatMessage,
  type LiveChatStart,
  type LiveChatVisitorHistory,
} from '@/lib/liveChat';

const isValidEmail = (value: string) => value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);

function isAdminRoute() {
  return typeof window !== 'undefined' && (
    window.location.pathname.startsWith('/admin') || window.location.hash.startsWith('#admin')
  );
}

export default function LiveChatWidget() {
  const [open, setOpen] = useState(false);
  const [token, setToken] = useState<string | null>(() => getStoredVisitorToken());
  const [session, setSession] = useState<LiveChatStart | null>(null);
  const [messages, setMessages] = useState<LiveChatMessage[]>([]);
  const [unread, setUnread] = useState(0);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [body, setBody] = useState('');
  const [loadingHistory, setLoadingHistory] = useState(Boolean(token));
  const [starting, setStarting] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const messageInputRef = useRef<HTMLTextAreaElement>(null);
  const startingRef = useRef(false);
  const sendingRef = useRef(false);

  const clearExpiredVisitorSession = useCallback(() => {
    storeVisitorToken(null);
    setToken(null);
    setSession(null);
    setMessages([]);
    setUnread(0);
    setLoadingHistory(false);
  }, []);

  const applyHistory = useCallback((history: LiveChatVisitorHistory, visitorToken: string) => {
    setSession({
      session_id: history.session_id,
      visitor_token: visitorToken,
      visitor_name: history.visitor_name,
      visitor_email: history.visitor_email,
      status: history.status,
    });
    setMessages(history.messages);
  }, []);

  const loadHistory = useCallback(async (visitorToken: string, showError = false) => {
    const { data, error: historyError } = await supabase.rpc('get_live_chat_history', {
      p_visitor_token: visitorToken,
    });
    const history = data as LiveChatVisitorHistory | null;
    if (historyError || !history) {
      if (/invalid or expired/i.test(historyError?.message || '')) clearExpiredVisitorSession();
      if (showError) setError(liveChatErrorMessage(historyError, 'Could not load this conversation.'));
      return false;
    }
    applyHistory(history, visitorToken);
    setUnread(open ? 0 : Number(history.unread_count || 0));
    return true;
  }, [applyHistory, clearExpiredVisitorSession, open]);

  const loadUnreadCount = useCallback(async (visitorToken: string, showError = false) => {
    const { data, error: unreadError } = await supabase.rpc('get_live_chat_unread_count', {
      p_visitor_token: visitorToken,
    });
    if (unreadError) {
      if (/invalid or expired/i.test(unreadError.message || '')) clearExpiredVisitorSession();
      if (showError) setError(liveChatErrorMessage(unreadError, 'Could not check for new replies.'));
      return false;
    }
    setUnread(Math.max(0, Number(data) || 0));
    return true;
  }, [clearExpiredVisitorSession]);

  useEffect(() => {
    if (!token || isAdminRoute()) return;
    let cancelled = false;
    const restore = open ? loadHistory(token) : loadUnreadCount(token);
    setLoadingHistory(open);
    void restore.finally(() => {
      if (!cancelled) setLoadingHistory(false);
    });
    return () => { cancelled = true; };
  }, [loadHistory, loadUnreadCount, open, token]);

  useEffect(() => {
    const handleOpen = () => {
      setError(null);
      setOpen(true);
      setUnread(0);
    };
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener(OPEN_LIVE_CHAT_EVENT, handleOpen);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener(OPEN_LIVE_CHAT_EVENT, handleOpen);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  useEffect(() => {
    if (!open || !token || isAdminRoute()) return;
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      void loadHistory(token, true);
    }, 5000);
    return () => window.clearInterval(interval);
  }, [loadHistory, open, token]);

  useEffect(() => {
    if (open || !token || isAdminRoute()) return;
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      void loadUnreadCount(token);
    }, 15000);
    return () => window.clearInterval(interval);
  }, [loadUnreadCount, open, token]);

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => {
      if (session) messageInputRef.current?.focus();
      else nameInputRef.current?.focus();
    }, 120);
    return () => window.clearTimeout(timer);
  }, [open, session]);

  useEffect(() => {
    if (open) messagesEndRef.current?.scrollIntoView({ block: 'end' });
  }, [messages, open]);

  const startChat = async (event: FormEvent) => {
    event.preventDefault();
    if (startingRef.current) return;
    startingRef.current = true;
    setStarting(true);
    setError(null);
    try {
      const cleanName = name.trim();
      const cleanEmail = email.trim();
      if (cleanName.length < 2 || cleanName.length > 80) {
        setError('Enter a name between 2 and 80 characters.');
        return;
      }
      if (cleanEmail && !isValidEmail(cleanEmail)) {
        setError('Enter a valid email address or leave it blank.');
        return;
      }

      const { data, error: startError } = await supabase.rpc('start_live_chat', {
        p_name: cleanName,
        p_email: cleanEmail || null,
      });
      const started = data as LiveChatStart | null;
      if (startError || !started?.visitor_token) {
        throw startError || new Error('The chat session could not be created.');
      }
      storeVisitorToken(started.visitor_token);
      setToken(started.visitor_token);
      setSession(started);
      setMessages([]);
      setUnread(0);
    } catch (startFailure) {
      setError(liveChatErrorMessage(startFailure, 'Could not start live chat. Please try again.'));
    } finally {
      startingRef.current = false;
      setStarting(false);
    }
  };

  const sendMessage = async () => {
    const cleanBody = body.trim();
    if (!token || !session || !cleanBody || sendingRef.current) return;
    if (cleanBody.length > 2000) {
      setError('Messages must be 2000 characters or fewer.');
      return;
    }

    sendingRef.current = true;
    setSending(true);
    setError(null);
    try {
      const { data, error: sendError } = await supabase.rpc('send_live_chat_message', {
        p_visitor_token: token,
        p_body: cleanBody,
      });
      const inserted = data as LiveChatMessage | null;
      if (sendError || !inserted) throw sendError || new Error('Your message could not be sent.');
      setMessages((current) => current.some((message) => message.id === inserted.id)
        ? current
        : [...current, inserted]);
      setBody('');
      await loadHistory(token, false);
    } catch (sendFailure) {
      setError(liveChatErrorMessage(sendFailure, 'Your message could not be sent. Please try again.'));
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  };

  const handleMessageKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      void sendMessage();
    }
  };

  if (isAdminRoute()) return null;

  return (
    <>
      <button
        type="button"
        onClick={() => { setOpen((value) => !value); setUnread(0); }}
        className="fixed bottom-5 right-5 z-[110] inline-flex min-h-12 items-center gap-2 rounded-full bg-gradient-to-br from-gold-300 to-gold-600 px-4 text-sm font-semibold text-ink-950 shadow-glow-gold transition-transform hover:scale-[1.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-300 focus-visible:ring-offset-2 focus-visible:ring-offset-ink-950"
        aria-label={open ? 'Close live chat' : 'Speak with your manager in live chat'}
        aria-expanded={open}
        aria-controls="live-chat-panel"
        data-no-translate
        translate="no"
      >
        {open ? <X className="h-5 w-5" /> : <MessageSquare className="h-5 w-5" />}
        <span className="hidden sm:inline">{open ? 'Close chat' : 'Live chat'}</span>
        {unread > 0 && !open && (
          <span className="grid min-w-5 place-items-center rounded-full bg-rose2-500 px-1 text-[11px] font-bold text-white">
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </button>

      {open && (
        <section
          id="live-chat-panel"
          className="fixed inset-x-3 bottom-20 z-[115] flex h-[min(600px,calc(100dvh-6rem))] flex-col overflow-hidden rounded-2xl border border-gold-400/20 bg-ink-900 shadow-3d-lg animate-slide-up sm:inset-x-auto sm:right-5 sm:w-[390px]"
          role="dialog"
          aria-labelledby="live-chat-title"
        >
          <header className="flex items-center gap-3 border-b border-white/5 bg-gradient-to-r from-gold-400/15 to-transparent px-4 py-4">
            <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-gold-400/15 text-gold-300">
              <Headphones className="h-5 w-5" />
            </div>
            <div className="min-w-0 flex-1">
              <h2 id="live-chat-title" className="font-display font-bold text-white">Speak with your manager</h2>
              <p className="text-xs text-gray-400">Replies from our team appear here automatically.</p>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="rounded-lg p-2 text-gray-400 transition-colors hover:bg-white/5 hover:text-white"
              aria-label="Close live chat panel"
            >
              <X className="h-5 w-5" />
            </button>
          </header>

          {!session ? (
            loadingHistory && token ? (
              <div className="flex flex-1 items-center justify-center p-8 text-center">
                <div>
                  <div className="mx-auto mb-3 h-8 w-8 animate-spin rounded-full border-2 border-gold-400/30 border-t-gold-400" />
                  <p className="text-sm text-gray-400">Restoring your conversation…</p>
                </div>
              </div>
            ) : (
              <form onSubmit={startChat} className="flex flex-1 flex-col overflow-y-auto p-5 scrollbar-hide">
                <div className="mb-5 rounded-xl border border-gold-400/15 bg-gold-400/[0.05] p-4">
                  <p className="text-sm font-medium text-gold-100">How can we help?</p>
                  <p className="mt-1 text-xs leading-relaxed text-gray-400">
                    No account is required. Share your name to start a private conversation with our team.
                  </p>
                </div>
                <div className="space-y-4">
                  <div>
                    <label htmlFor="live-chat-name" className="label mb-1.5 block">Your name</label>
                    <input
                      ref={nameInputRef}
                      id="live-chat-name"
                      type="text"
                      value={name}
                      onChange={(event) => setName(event.target.value)}
                      placeholder="Enter your name"
                      autoComplete="name"
                      maxLength={80}
                      className="input-field"
                    />
                  </div>
                  <div>
                    <label htmlFor="live-chat-email" className="label mb-1.5 block">Email <span className="font-normal text-gray-600">(optional)</span></label>
                    <input
                      id="live-chat-email"
                      type="email"
                      value={email}
                      onChange={(event) => setEmail(event.target.value)}
                      placeholder="you@example.com"
                      autoComplete="email"
                      maxLength={254}
                      className="input-field"
                    />
                    <p className="mt-1.5 text-xs text-gray-600">Receive an email when our team replies.</p>
                  </div>
                </div>
                {error && (
                  <div className="mt-4 rounded-xl border border-rose2-500/20 bg-rose2-500/10 p-3 text-sm text-rose2-400" role="alert">
                    {error}
                  </div>
                )}
                <button type="submit" disabled={starting || name.trim().length < 2} className="btn-primary mt-auto w-full disabled:opacity-40">
                  {starting ? 'Starting chat…' : 'Start live chat'}
                  <Send className="h-4 w-4" />
                </button>
                <p className="mt-3 flex items-start gap-2 text-[11px] leading-relaxed text-gray-600">
                  <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald2-400" />
                  Never share passwords, PINs, full card numbers, or identity documents in chat.
                </p>
              </form>
            )
          ) : (
            <>
              <div className="flex-1 space-y-3 overflow-y-auto p-4 scrollbar-hide" aria-live="polite" aria-relevant="additions">
                {messages.length === 0 ? (
                  <div className="flex h-full flex-col items-center justify-center px-5 text-center">
                    <MessageSquare className="mb-3 h-10 w-10 text-gold-400/30" />
                    <p className="text-sm font-medium text-white">Send a message to begin</p>
                    <p className="mt-1 max-w-[260px] text-xs leading-relaxed text-gray-500">
                      Our team can see this conversation in the admin panel and reply here.
                    </p>
                  </div>
                ) : (
                  messages.map((message) => (
                    <div key={message.id} className={`flex ${message.sender === 'guest' ? 'justify-end' : 'justify-start'}`}>
                      <div className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed ${
                        message.sender === 'guest'
                          ? 'rounded-br-sm bg-gradient-to-br from-gold-400 to-gold-600 text-ink-950'
                          : 'rounded-bl-sm bg-ink-700 text-white'
                      }`}>
                        {message.sender === 'admin' && <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-gold-300">Support team</div>}
                        <p className="whitespace-pre-wrap break-words">{message.body}</p>
                        <div className={`mt-1 text-[10px] ${message.sender === 'guest' ? 'text-ink-950/60' : 'text-gray-500'}`}>
                          {formatDateTime(message.created_at)}
                        </div>
                      </div>
                    </div>
                  ))
                )}
                <div ref={messagesEndRef} />
              </div>
              <div className="border-t border-white/5 p-3">
                {error && (
                  <div className="mb-2 rounded-lg border border-rose2-500/20 bg-rose2-500/10 px-3 py-2 text-xs text-rose2-400" role="alert">
                    {error}
                  </div>
                )}
                <div className="flex items-end gap-2">
                  <textarea
                    ref={messageInputRef}
                    value={body}
                    onChange={(event) => setBody(event.target.value)}
                    onKeyDown={handleMessageKeyDown}
                    placeholder="Type your message…"
                    rows={1}
                    maxLength={2000}
                    className="input-field max-h-28 min-h-[44px] flex-1 resize-none py-3"
                    aria-label="Live chat message"
                  />
                  <button
                    type="button"
                    onClick={() => void sendMessage()}
                    disabled={sending || !body.trim()}
                    className="btn-primary min-h-[44px] shrink-0 px-3 disabled:opacity-40"
                    aria-label="Send live chat message"
                  >
                    <Send className="h-4 w-4" />
                  </button>
                </div>
                <div className="mt-2 flex items-center justify-between gap-2 text-[10px] text-gray-600">
                  <span>Private visitor chat</span>
                  <span>{body.length}/2000</span>
                </div>
              </div>
            </>
          )}
        </section>
      )}
    </>
  );
}
