-- Global visitor live chat with private bearer sessions and admin-only replies.
--
-- Browser clients never receive direct SELECT/INSERT/UPDATE access to these
-- tables. Visitors use an unguessable token through SECURITY DEFINER RPCs, and
-- the admin inbox must exchange the existing admin password hash for a short-
-- lived server-side chat token. Message polling in the UI is the cross-device
-- delivery mechanism, so chat does not depend on Realtime being enabled.

CREATE TABLE IF NOT EXISTS live_chat_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  visitor_token uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  visitor_name text NOT NULL CHECK (char_length(btrim(visitor_name)) BETWEEN 2 AND 80),
  visitor_email text CHECK (visitor_email IS NULL OR char_length(visitor_email) <= 254),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  last_message_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS live_chat_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES live_chat_sessions(id) ON DELETE CASCADE,
  sender text NOT NULL CHECK (sender IN ('guest', 'admin')),
  body text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 2000),
  read boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS live_chat_admin_tokens (
  token uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '12 hours')
);

CREATE INDEX IF NOT EXISTS live_chat_messages_session_idx
  ON live_chat_messages (session_id, created_at);
CREATE INDEX IF NOT EXISTS live_chat_sessions_activity_idx
  ON live_chat_sessions (last_message_at DESC);
CREATE INDEX IF NOT EXISTS live_chat_admin_tokens_expiry_idx
  ON live_chat_admin_tokens (expires_at);

ALTER TABLE live_chat_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE live_chat_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE live_chat_admin_tokens ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON live_chat_sessions FROM anon, authenticated;
REVOKE ALL ON live_chat_messages FROM anon, authenticated;
REVOKE ALL ON live_chat_admin_tokens FROM anon, authenticated;
GRANT ALL ON live_chat_sessions, live_chat_messages, live_chat_admin_tokens TO service_role;

CREATE OR REPLACE FUNCTION public.start_live_chat(p_name text, p_email text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_name text := btrim(coalesce(p_name, ''));
  v_email text := nullif(btrim(coalesce(p_email, '')), '');
  v_session_id uuid;
  v_visitor_token uuid;
BEGIN
  IF char_length(v_name) < 2 OR char_length(v_name) > 80 THEN
    RAISE EXCEPTION 'Enter a name between 2 and 80 characters.';
  END IF;
  IF v_email IS NOT NULL AND (char_length(v_email) > 254 OR v_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$') THEN
    RAISE EXCEPTION 'Enter a valid email address or leave it blank.';
  END IF;

  INSERT INTO public.live_chat_sessions (visitor_name, visitor_email)
  VALUES (v_name, v_email)
  RETURNING id, visitor_token INTO v_session_id, v_visitor_token;

  RETURN jsonb_build_object(
    'session_id', v_session_id,
    'visitor_token', v_visitor_token,
    'visitor_name', v_name,
    'visitor_email', v_email,
    'status', 'open'
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.get_live_chat_history(p_visitor_token uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_session public.live_chat_sessions%ROWTYPE;
  v_unread integer := 0;
BEGIN
  SELECT * INTO v_session
  FROM public.live_chat_sessions
  WHERE visitor_token = p_visitor_token;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'This chat session is invalid or expired. Start a new chat.';
  END IF;

  SELECT count(*) INTO v_unread
  FROM public.live_chat_messages
  WHERE session_id = v_session.id AND sender = 'admin' AND read = false;

  UPDATE public.live_chat_messages
  SET read = true
  WHERE session_id = v_session.id AND sender = 'admin' AND read = false;

  RETURN jsonb_build_object(
    'session_id', v_session.id,
    'visitor_name', v_session.visitor_name,
    'visitor_email', v_session.visitor_email,
    'status', v_session.status,
    'unread_count', v_unread,
    'messages', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', m.id,
        'session_id', m.session_id,
        'sender', m.sender,
        'body', m.body,
        'read', m.read,
        'created_at', m.created_at
      ) ORDER BY m.created_at)
      FROM public.live_chat_messages m
      WHERE m.session_id = v_session.id
    ), '[]'::jsonb)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.get_live_chat_unread_count(p_visitor_token uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_session_id uuid;
  v_unread integer := 0;
BEGIN
  SELECT id INTO v_session_id
  FROM public.live_chat_sessions
  WHERE visitor_token = p_visitor_token;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'This chat session is invalid or expired. Start a new chat.';
  END IF;

  SELECT count(*) INTO v_unread
  FROM public.live_chat_messages
  WHERE session_id = v_session_id AND sender = 'admin' AND read = false;

  RETURN v_unread;
END;
$$;

CREATE OR REPLACE FUNCTION public.send_live_chat_message(p_visitor_token uuid, p_body text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_session public.live_chat_sessions%ROWTYPE;
  v_body text := btrim(coalesce(p_body, ''));
  v_recent integer;
  v_message public.live_chat_messages%ROWTYPE;
BEGIN
  SELECT * INTO v_session
  FROM public.live_chat_sessions
  WHERE visitor_token = p_visitor_token;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'This chat session is invalid or expired. Start a new chat.';
  END IF;
  IF v_session.status <> 'open' THEN
    RAISE EXCEPTION 'This chat is closed. Please start a new conversation.';
  END IF;
  IF char_length(v_body) < 1 OR char_length(v_body) > 2000 THEN
    RAISE EXCEPTION 'Messages must be between 1 and 2000 characters.';
  END IF;

  SELECT count(*) INTO v_recent
  FROM public.live_chat_messages
  WHERE session_id = v_session.id
    AND sender = 'guest'
    AND created_at > now() - interval '30 seconds';
  IF v_recent >= 10 THEN
    RAISE EXCEPTION 'You are sending messages too quickly. Please wait a moment.';
  END IF;

  INSERT INTO public.live_chat_messages (session_id, sender, body)
  VALUES (v_session.id, 'guest', v_body)
  RETURNING * INTO v_message;

  UPDATE public.live_chat_sessions
  SET updated_at = now(), last_message_at = now()
  WHERE id = v_session.id;

  RETURN jsonb_build_object(
    'id', v_message.id,
    'session_id', v_message.session_id,
    'sender', v_message.sender,
    'body', v_message.body,
    'read', v_message.read,
    'created_at', v_message.created_at
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.authenticate_live_chat_admin(p_password_hash text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_expected text;
  v_token uuid;
BEGIN
  SELECT admin_password_hash INTO v_expected
  FROM public.admin_settings
  WHERE id = 1;

  IF v_expected IS NULL OR v_expected = 'seed' OR p_password_hash IS NULL OR p_password_hash <> v_expected THEN
    RETURN NULL;
  END IF;

  DELETE FROM public.live_chat_admin_tokens WHERE expires_at <= now();
  INSERT INTO public.live_chat_admin_tokens DEFAULT VALUES RETURNING token INTO v_token;
  RETURN v_token;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_live_chat_admin_conversations(p_admin_token uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.live_chat_admin_tokens
    WHERE token = p_admin_token AND expires_at > now()
  ) THEN
    RAISE EXCEPTION 'Invalid or expired admin chat session.';
  END IF;

  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'id', s.id,
      'visitor_name', s.visitor_name,
      'visitor_email', s.visitor_email,
      'status', s.status,
      'created_at', s.created_at,
      'last_message_at', s.last_message_at,
      'unread_count', coalesce((
        SELECT count(*) FROM public.live_chat_messages unread
        WHERE unread.session_id = s.id AND unread.sender = 'guest' AND unread.read = false
      ), 0),
      'last_message', (
        SELECT latest.body FROM public.live_chat_messages latest
        WHERE latest.session_id = s.id
        ORDER BY latest.created_at DESC LIMIT 1
      )
    ) ORDER BY s.last_message_at DESC)
    FROM public.live_chat_sessions s
  ), '[]'::jsonb);
END;
$$;

CREATE OR REPLACE FUNCTION public.get_live_chat_admin_history(p_admin_token uuid, p_session_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_session public.live_chat_sessions%ROWTYPE;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.live_chat_admin_tokens
    WHERE token = p_admin_token AND expires_at > now()
  ) THEN
    RAISE EXCEPTION 'Invalid or expired admin chat session.';
  END IF;

  SELECT * INTO v_session FROM public.live_chat_sessions WHERE id = p_session_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Chat conversation not found.';
  END IF;

  UPDATE public.live_chat_messages
  SET read = true
  WHERE session_id = v_session.id AND sender = 'guest' AND read = false;

  RETURN jsonb_build_object(
    'session_id', v_session.id,
    'visitor_name', v_session.visitor_name,
    'visitor_email', v_session.visitor_email,
    'status', v_session.status,
    'messages', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', m.id,
        'session_id', m.session_id,
        'sender', m.sender,
        'body', m.body,
        'read', m.read,
        'created_at', m.created_at
      ) ORDER BY m.created_at)
      FROM public.live_chat_messages m
      WHERE m.session_id = v_session.id
    ), '[]'::jsonb)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.send_live_chat_admin_reply(p_admin_token uuid, p_session_id uuid, p_body text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_body text := btrim(coalesce(p_body, ''));
  v_message public.live_chat_messages%ROWTYPE;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.live_chat_admin_tokens
    WHERE token = p_admin_token AND expires_at > now()
  ) THEN
    RAISE EXCEPTION 'Invalid or expired admin chat session.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.live_chat_sessions WHERE id = p_session_id AND status = 'open') THEN
    RAISE EXCEPTION 'Chat conversation not found or closed.';
  END IF;
  IF char_length(v_body) < 1 OR char_length(v_body) > 2000 THEN
    RAISE EXCEPTION 'Replies must be between 1 and 2000 characters.';
  END IF;

  INSERT INTO public.live_chat_messages (session_id, sender, body)
  VALUES (p_session_id, 'admin', v_body)
  RETURNING * INTO v_message;

  UPDATE public.live_chat_sessions
  SET updated_at = now(), last_message_at = now()
  WHERE id = p_session_id;

  RETURN jsonb_build_object(
    'id', v_message.id,
    'session_id', v_message.session_id,
    'sender', v_message.sender,
    'body', v_message.body,
    'read', v_message.read,
    'created_at', v_message.created_at
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.sign_out_live_chat_admin(p_admin_token uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  DELETE FROM public.live_chat_admin_tokens WHERE token = p_admin_token;
  RETURN true;
END;
$$;

-- Queue durable email alerts in the same transaction as each chat message.
CREATE OR REPLACE FUNCTION public.queue_live_chat_email_alert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_session public.live_chat_sessions%ROWTYPE;
  v_recipient text;
  v_subject text;
  v_message text;
BEGIN
  SELECT * INTO v_session FROM public.live_chat_sessions WHERE id = NEW.session_id;

  IF NEW.sender = 'guest' THEN
    v_recipient := '__ADMIN__';
    v_subject := 'New Live Chat Message - Alliance Global Bank';
    v_message := format(
      'A visitor sent a live chat message.%sVisitor: %s%sEmail: %s%sMessage: %s',
      E'\n\n', v_session.visitor_name,
      E'\n', coalesce(v_session.visitor_email, 'Not provided'),
      E'\n\n', left(NEW.body, 2000)
    );
  ELSIF v_session.visitor_email ~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' THEN
    v_recipient := v_session.visitor_email;
    v_subject := 'New Live Chat Reply - Alliance Global Bank';
    v_message := format('Our support team replied in live chat:%s%s%s', E'\n\n', NEW.body, E'\n\nSign in to Alliance Global Bank to continue the conversation.');
  ELSE
    RETURN NEW;
  END IF;

  INSERT INTO public.email_outbox (event_key, recipient, subject, message)
  VALUES (NEW.id, v_recipient, v_subject, left(v_message, 10000))
  ON CONFLICT (event_key) DO NOTHING;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS live_chat_email_alert_trigger ON public.live_chat_messages;
CREATE TRIGGER live_chat_email_alert_trigger
AFTER INSERT ON public.live_chat_messages
FOR EACH ROW EXECUTE FUNCTION public.queue_live_chat_email_alert();

REVOKE ALL ON FUNCTION public.start_live_chat(text, text) FROM public;
REVOKE ALL ON FUNCTION public.get_live_chat_history(uuid) FROM public;
REVOKE ALL ON FUNCTION public.get_live_chat_unread_count(uuid) FROM public;
REVOKE ALL ON FUNCTION public.send_live_chat_message(uuid, text) FROM public;
REVOKE ALL ON FUNCTION public.authenticate_live_chat_admin(text) FROM public;
REVOKE ALL ON FUNCTION public.get_live_chat_admin_conversations(uuid) FROM public;
REVOKE ALL ON FUNCTION public.get_live_chat_admin_history(uuid, uuid) FROM public;
REVOKE ALL ON FUNCTION public.send_live_chat_admin_reply(uuid, uuid, text) FROM public;
REVOKE ALL ON FUNCTION public.sign_out_live_chat_admin(uuid) FROM public;
REVOKE ALL ON FUNCTION public.queue_live_chat_email_alert() FROM public;

GRANT EXECUTE ON FUNCTION public.start_live_chat(text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_live_chat_history(uuid) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_live_chat_unread_count(uuid) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.send_live_chat_message(uuid, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.authenticate_live_chat_admin(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_live_chat_admin_conversations(uuid) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_live_chat_admin_history(uuid, uuid) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.send_live_chat_admin_reply(uuid, uuid, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sign_out_live_chat_admin(uuid) TO anon, authenticated;
