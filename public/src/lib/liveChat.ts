import { supabase } from '@/lib/supabase';

export const LIVE_CHAT_TOKEN_KEY = 'agl_live_chat_visitor_token';
export const OPEN_LIVE_CHAT_EVENT = 'agl:open-live-chat';

export type LiveChatMessage = {
  id: string;
  session_id: string;
  sender: 'guest' | 'admin';
  body: string;
  read: boolean;
  created_at: string;
};

export type LiveChatVisitorHistory = {
  session_id: string;
  visitor_name: string;
  visitor_email: string | null;
  status: 'open' | 'closed';
  unread_count: number;
  messages: LiveChatMessage[];
};

export type LiveChatStart = {
  session_id: string;
  visitor_token: string;
  visitor_name: string;
  visitor_email: string | null;
  status: 'open' | 'closed';
};

export type LiveChatConversation = {
  id: string;
  visitor_name: string;
  visitor_email: string | null;
  status: 'open' | 'closed';
  created_at: string;
  last_message_at: string;
  unread_count: number;
  last_message: string | null;
};

export type LiveChatAdminHistory = {
  session_id: string;
  visitor_name: string;
  visitor_email: string | null;
  status: 'open' | 'closed';
  messages: LiveChatMessage[];
};

export function openLiveChat() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(OPEN_LIVE_CHAT_EVENT));
  }
}

export function getStoredVisitorToken(): string | null {
  try {
    const token = window.localStorage.getItem(LIVE_CHAT_TOKEN_KEY);
    return token && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(token)
      ? token
      : null;
  } catch {
    return null;
  }
}

export function storeVisitorToken(token: string | null) {
  try {
    if (token) window.localStorage.setItem(LIVE_CHAT_TOKEN_KEY, token);
    else window.localStorage.removeItem(LIVE_CHAT_TOKEN_KEY);
  } catch {
    // Chat still works when browser storage is unavailable.
  }
}

export function liveChatErrorMessage(error: unknown, fallback = 'Live chat is unavailable. Please try again.') {
  const message = error instanceof Error ? error.message : String(error || '');
  if (/Could not find the function|schema cache|PGRST202/i.test(message)) {
    return 'Live chat is not configured yet. Apply the 20261128130000_add_live_chat.sql migration in Supabase, then reload.';
  }
  if (/Invalid or expired admin chat session/i.test(message)) {
    return 'Your admin chat session expired. Enter the admin password again.';
  }
  return message || fallback;
}

export async function authenticateLiveChatAdmin(passwordHash: string): Promise<string | null> {
  const { data, error } = await supabase.rpc('authenticate_live_chat_admin', {
    p_password_hash: passwordHash,
  });
  if (error) throw error;
  return typeof data === 'string' ? data : null;
}

export async function signOutLiveChatAdmin(token: string | null) {
  if (!token) return;
  try {
    await supabase.rpc('sign_out_live_chat_admin', { p_admin_token: token });
  } catch {
    // The local admin session is still cleared if the network is unavailable.
  }
}
