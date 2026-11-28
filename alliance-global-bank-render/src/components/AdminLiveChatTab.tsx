import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Headphones, LockKeyhole, RefreshCw, Send } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { formatDateTime, simpleHash } from '@/lib/utils';
import {
  authenticateLiveChatAdmin,
  liveChatErrorMessage,
  type LiveChatAdminHistory,
  type LiveChatConversation,
  type LiveChatMessage,
} from '@/lib/liveChat';

type Props = {
  token: string | null;
  onTokenChange: (token: string | null) => void;
};

export default function AdminLiveChatTab({ token, onTokenChange }: Props) {
  const [conversations, setConversations] = useState<LiveChatConversation[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [messages, setMessages] = useState<LiveChatMessage[]>([]);
  const [visitor, setVisitor] = useState<Pick<LiveChatAdminHistory, 'visitor_name' | 'visitor_email' | 'status'> | null>(null);
  const [body, setBody] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [authenticating, setAuthenticating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sendingRef = useRef(false);

  const handleChatError = useCallback((chatError: unknown, showError = true) => {
    const message = chatError instanceof Error ? chatError.message : String(chatError);
    if (/Invalid or expired admin chat session/i.test(message)) {
      onTokenChange(null);
      setSelectedId(null);
      setMessages([]);
      setVisitor(null);
      setError(liveChatErrorMessage(chatError));
      return;
    }
    if (showError) setError(liveChatErrorMessage(chatError));
  }, [onTokenChange]);

  const loadConversations = useCallback(async (showError = false) => {
    if (!token) return;
    try {
      const { data, error: loadError } = await supabase.rpc('get_live_chat_admin_conversations', {
        p_admin_token: token,
      });
      if (loadError) throw loadError;
      setConversations((data || []) as LiveChatConversation[]);
      if (showError) setError(null);
    } catch (loadFailure) {
      handleChatError(loadFailure, showError);
    }
  }, [handleChatError, token]);

  const loadHistory = useCallback(async (sessionId: string, showError = false) => {
    if (!token) return;
    try {
      const { data, error: historyError } = await supabase.rpc('get_live_chat_admin_history', {
        p_admin_token: token,
        p_session_id: sessionId,
      });
      if (historyError) throw historyError;
      const history = data as LiveChatAdminHistory | null;
      if (!history) throw new Error('Conversation could not be loaded.');
      setMessages(history.messages);
      setVisitor({
        visitor_name: history.visitor_name,
        visitor_email: history.visitor_email,
        status: history.status,
      });
      if (showError) setError(null);
    } catch (historyFailure) {
      handleChatError(historyFailure, showError);
    }
  }, [handleChatError, token]);

  useEffect(() => {
    if (!token) return;
    setLoading(true);
    void loadConversations(true).finally(() => setLoading(false));
    const interval = window.setInterval(() => {
      if (document.visibilityState !== 'hidden') void loadConversations();
    }, 5000);
    return () => window.clearInterval(interval);
  }, [loadConversations, token]);

  useEffect(() => {
    if (!token || !selectedId) return;
    setHistoryLoading(true);
    void loadHistory(selectedId, true).finally(() => setHistoryLoading(false));
    const interval = window.setInterval(() => {
      if (document.visibilityState !== 'hidden') void loadHistory(selectedId);
    }, 5000);
    return () => window.clearInterval(interval);
  }, [loadHistory, selectedId, token]);

  const authenticate = async (event: FormEvent) => {
    event.preventDefault();
    if (authenticating || !password) return;
    setAuthenticating(true);
    setError(null);
    try {
      const adminToken = await authenticateLiveChatAdmin(simpleHash(password));
      if (!adminToken) {
        setError('Incorrect admin password.');
        return;
      }
      onTokenChange(adminToken);
      setPassword('');
    } catch (authFailure) {
      setError(liveChatErrorMessage(authFailure, 'Could not authenticate the live chat inbox.'));
    } finally {
      setAuthenticating(false);
    }
  };

  const sendReply = async () => {
    const cleanBody = body.trim();
    if (!token || !selectedId || !cleanBody || sendingRef.current) return;
    if (cleanBody.length > 2000) {
      setError('Replies must be 2000 characters or fewer.');
      return;
    }
    sendingRef.current = true;
    setSending(true);
    setError(null);
    try {
      const { error: sendError } = await supabase.rpc('send_live_chat_admin_reply', {
        p_admin_token: token,
        p_session_id: selectedId,
        p_body: cleanBody,
      });
      if (sendError) throw sendError;
      setBody('');
      await Promise.all([loadHistory(selectedId, true), loadConversations()]);
    } catch (sendFailure) {
      handleChatError(sendFailure);
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  };

  if (!token) {
    return (
      <div className="space-y-6 animate-fade-in">
        <div>
          <h1 className="font-display font-extrabold text-2xl text-white">Live Chat</h1>
          <p className="text-gray-500 text-sm">Reply to visitors from the public website.</p>
        </div>
        <div className="glass-card max-w-md p-6">
          <div className="mb-5 grid h-12 w-12 place-items-center rounded-xl bg-gold-400/15 text-gold-300">
            <LockKeyhole className="h-6 w-6" />
          </div>
          <h2 className="font-display font-bold text-white">Unlock the chat inbox</h2>
          <p className="mb-5 mt-1 text-sm leading-relaxed text-gray-500">
            Enter your admin password to create a private, 12-hour live chat session. Your password is not stored in the browser.
          </p>
          <form onSubmit={authenticate} className="space-y-4">
            <div>
              <label htmlFor="live-chat-admin-password" className="label mb-1.5 block">Admin password</label>
              <input
                id="live-chat-admin-password"
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                className="input-field"
                autoComplete="current-password"
                placeholder="Enter admin password"
              />
            </div>
            {error && (
              <div className="rounded-xl border border-rose2-500/20 bg-rose2-500/10 p-3 text-sm text-rose2-400" role="alert">
                {error}
              </div>
            )}
            <button type="submit" disabled={authenticating || !password} className="btn-primary w-full disabled:opacity-40">
              {authenticating ? 'Unlocking…' : 'Open live chat inbox'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  const selected = conversations.find((conversation) => conversation.id === selectedId) || null;

  return (
    <div className="space-y-6 animate-fade-in">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display font-extrabold text-2xl text-white">Live Chat</h1>
          <p className="text-gray-500 text-sm">Visitor conversations from every device, answered here.</p>
        </div>
        <button type="button" onClick={() => void loadConversations(true)} className="btn-ghost px-4 py-2 text-sm">
          <RefreshCw className="h-4 w-4" /> Refresh
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-rose2-500/20 bg-rose2-500/10 p-3 text-sm text-rose2-400" role="alert">
          {error}
        </div>
      )}

      <div className="grid gap-4 lg:h-[65vh] lg:grid-cols-[300px_1fr]">
        <div className="glass-card overflow-hidden p-3">
          <div className="mb-3 flex items-center justify-between px-2 pt-1">
            <span className="text-sm font-semibold text-white">Conversations</span>
            <span className="rounded-full bg-white/5 px-2 py-0.5 text-xs text-gray-400">{conversations.length}</span>
          </div>
          <div className="max-h-64 space-y-1 overflow-y-auto scrollbar-hide lg:max-h-none">
            {loading && conversations.length === 0 ? (
              <div className="flex justify-center py-10"><div className="h-7 w-7 animate-spin rounded-full border-2 border-gold-400/30 border-t-gold-400" /></div>
            ) : conversations.length === 0 ? (
              <div className="px-3 py-10 text-center">
                <Headphones className="mx-auto mb-3 h-9 w-9 text-gray-700" />
                <p className="text-sm text-gray-500">No visitor chats yet.</p>
                <p className="mt-1 text-xs text-gray-600">New conversations appear here automatically.</p>
              </div>
            ) : (
              conversations.map((conversation) => (
                <button
                  key={conversation.id}
                  type="button"
                  onClick={() => { setSelectedId(conversation.id); setBody(''); setError(null); }}
                  className={`w-full rounded-xl border px-3 py-3 text-left transition-all ${
                    selectedId === conversation.id
                      ? 'border-gold-400/20 bg-gold-400/15'
                      : 'border-transparent hover:bg-white/5'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <div className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-gradient-to-br from-gold-400 to-gold-600 font-display text-sm font-bold text-ink-950">
                      {conversation.visitor_name[0]?.toUpperCase() || 'V'}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium text-white">{conversation.visitor_name}</div>
                      <div className="truncate text-xs text-gray-500">{conversation.visitor_email || 'Email not provided'}</div>
                    </div>
                    {conversation.unread_count > 0 && (
                      <span className="grid min-w-5 place-items-center rounded-full bg-rose2-500 px-1 text-[11px] font-bold text-white">
                        {conversation.unread_count > 9 ? '9+' : conversation.unread_count}
                      </span>
                    )}
                  </div>
                  <p className="mt-2 truncate text-xs text-gray-500">{conversation.last_message || 'No messages yet'}</p>
                  <p className="mt-1 text-[10px] text-gray-600">{formatDateTime(conversation.last_message_at)}</p>
                </button>
              ))
            )}
          </div>
        </div>

        <div className="glass-card flex min-h-[420px] flex-col overflow-hidden p-4">
          {!selectedId || !selected ? (
            <div className="flex flex-1 items-center justify-center text-center">
              <div>
                <Headphones className="mx-auto mb-3 h-10 w-10 text-gray-700" />
                <p className="text-sm text-gray-500">Select a visitor conversation to reply.</p>
              </div>
            </div>
          ) : (
            <>
              <div className="mb-3 border-b border-white/5 pb-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="font-display font-bold text-white">{visitor?.visitor_name || selected.visitor_name}</h2>
                    <p className="text-xs text-gray-500">{visitor?.visitor_email || selected.visitor_email || 'Email not provided'}</p>
                  </div>
                  <span className={`chip ${selected.status === 'open' ? 'bg-emerald2-500/15 text-emerald2-400' : 'bg-white/5 text-gray-400'}`}>
                    {selected.status}
                  </span>
                </div>
              </div>
              <div className="flex-1 space-y-3 overflow-y-auto scrollbar-hide" aria-live="polite" aria-relevant="additions">
                {historyLoading && messages.length === 0 ? (
                  <div className="flex justify-center py-10"><div className="h-7 w-7 animate-spin rounded-full border-2 border-gold-400/30 border-t-gold-400" /></div>
                ) : messages.length === 0 ? (
                  <p className="py-8 text-center text-sm text-gray-500">No messages in this conversation yet.</p>
                ) : (
                  messages.map((message) => (
                    <div key={message.id} className={`flex ${message.sender === 'admin' ? 'justify-end' : 'justify-start'}`}>
                      <div className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed ${
                        message.sender === 'admin'
                          ? 'rounded-br-sm bg-gradient-to-br from-gold-400 to-gold-600 text-ink-950'
                          : 'rounded-bl-sm bg-ink-700 text-white'
                      }`}>
                        {message.sender === 'guest' && <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-gold-300">Visitor</div>}
                        <p className="whitespace-pre-wrap break-words">{message.body}</p>
                        <div className={`mt-1 text-[10px] ${message.sender === 'admin' ? 'text-ink-950/60' : 'text-gray-500'}`}>
                          {formatDateTime(message.created_at)}
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>
              <div className="mt-3 flex gap-2 border-t border-white/5 pt-3">
                <textarea
                  value={body}
                  onChange={(event) => setBody(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && !event.shiftKey) {
                      event.preventDefault();
                      void sendReply();
                    }
                  }}
                  rows={1}
                  maxLength={2000}
                  placeholder="Reply to visitor…"
                  className="input-field max-h-28 min-h-[44px] flex-1 resize-none py-3"
                  aria-label="Live chat reply"
                />
                <button
                  type="button"
                  onClick={() => void sendReply()}
                  disabled={sending || !body.trim()}
                  className="btn-primary min-h-[44px] shrink-0 px-4 disabled:opacity-40"
                >
                  <Send className="h-4 w-4" />
                  <span className="hidden sm:inline">{sending ? 'Sending…' : 'Send'}</span>
                </button>
              </div>
              <p className="mt-2 text-right text-[10px] text-gray-600">{body.length}/2000</p>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
