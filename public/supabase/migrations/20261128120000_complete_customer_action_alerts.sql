-- Complete durable customer action alerts.
--
-- Every meaningful customer action queues its email in the same database
-- transaction as the action itself. The browser may immediately invoke the
-- email worker, but a crash or closed tab cannot lose the queued alert.

ALTER TABLE customers ADD COLUMN IF NOT EXISTS alert_version bigint NOT NULL DEFAULT 0;
ALTER TABLE cards ADD COLUMN IF NOT EXISTS status_version bigint NOT NULL DEFAULT 0;

CREATE OR REPLACE FUNCTION increment_customer_alert_version() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  NEW.alert_version := OLD.alert_version + 1;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION increment_card_status_version() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  NEW.status_version := OLD.status_version + 1;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS customers_increment_alert_version ON customers;
CREATE TRIGGER customers_increment_alert_version
BEFORE UPDATE ON customers
FOR EACH ROW EXECUTE FUNCTION increment_customer_alert_version();

DROP TRIGGER IF EXISTS cards_increment_status_version ON cards;
CREATE TRIGGER cards_increment_status_version
BEFORE UPDATE ON cards
FOR EACH ROW EXECUTE FUNCTION increment_card_status_version();

CREATE OR REPLACE FUNCTION enqueue_loan_application_email() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_customer customers%ROWTYPE;
BEGIN
  IF NEW.status <> 'pending' THEN RETURN NEW; END IF;
  SELECT * INTO v_customer FROM customers WHERE id = NEW.customer_id;
  IF NOT FOUND THEN RETURN NEW; END IF;

  PERFORM queue_email_event(
    v_customer.email,
    'Loan Application Received - Alliance Global Bank',
    'Your loan application for ' || format_usd_amount(NEW.amount) || ' at ' || NEW.interest_rate ||
      '% APR for ' || NEW.term_months || ' months has been received and is pending review. We will email you once a decision has been made.',
    NEW.id::text || ':loan-received'
  );
  PERFORM queue_email_event(
    '__ADMIN__',
    'New Loan Application - Alliance Global Bank',
    'A new loan application is pending review: ' || format_usd_amount(NEW.amount) || ' at ' || NEW.interest_rate ||
      '% APR for ' || NEW.term_months || ' months.' || chr(10) || chr(10) ||
      'Customer: ' || v_customer.full_name || ' (' || v_customer.email || ')',
    NEW.id::text
  );
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION enqueue_card_request_email() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_customer customers%ROWTYPE;
BEGIN
  IF NEW.status <> 'pending' THEN RETURN NEW; END IF;
  SELECT * INTO v_customer FROM customers WHERE id = NEW.customer_id;
  IF NOT FOUND THEN RETURN NEW; END IF;

  PERFORM queue_email_event(
    v_customer.email,
    'Card Request Received - Alliance Global Bank',
    'Your ' || NEW.type || ' card request (•••• ' || NEW.card_number_last4 ||
      ') has been received and is pending review. We will email you once a decision has been made.',
    NEW.id::text || ':card-requested'
  );
  PERFORM queue_email_event(
    '__ADMIN__',
    'New Card Request - Alliance Global Bank',
    'A new ' || NEW.type || ' card request (•••• ' || NEW.card_number_last4 || ') is pending review.' ||
      chr(10) || chr(10) || 'Customer: ' || v_customer.full_name || ' (' || v_customer.email || ')',
    NEW.id::text
  );
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION enqueue_customer_message_email() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_customer customers%ROWTYPE;
BEGIN
  IF NEW.sender <> 'customer' THEN RETURN NEW; END IF;
  SELECT * INTO v_customer FROM customers WHERE id = NEW.customer_id;
  IF NOT FOUND THEN RETURN NEW; END IF;

  PERFORM queue_email_event(
    v_customer.email,
    'Message Received - Alliance Global Bank',
    'Your support message has been received: ' || left(NEW.body, 1000) || chr(10) || chr(10) ||
      'Our support team will respond shortly.',
    NEW.id::text || ':message-received'
  );
  PERFORM queue_email_event(
    '__ADMIN__',
    'New Customer Message - Alliance Global Bank',
    'A customer sent a new support message: ' || left(NEW.body, 1000) || chr(10) || chr(10) ||
      'Customer: ' || v_customer.full_name || ' (' || v_customer.email || ')',
    NEW.id::text
  );
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION enqueue_card_decision_email() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_customer customers%ROWTYPE;
  v_subject text;
  v_message text;
  v_event_key text;
BEGIN
  IF OLD.status = NEW.status THEN RETURN NEW; END IF;

  IF OLD.status = 'pending' AND NEW.status = 'active' THEN
    v_subject := 'Card Approved - Alliance Global Bank';
    v_message := 'Your ' || NEW.type || ' card request has been approved. Your card (•••• ' ||
      NEW.card_number_last4 || ') is now active.';
    v_event_key := NEW.id::text || ':card-approved';
  ELSIF OLD.status = 'pending' AND NEW.status = 'declined' THEN
    v_subject := 'Card Update - Alliance Global Bank';
    v_message := 'Your ' || NEW.type || ' card request has been declined. Please contact Alliance Global Bank.';
    v_event_key := NEW.id::text || ':card-declined';
  ELSIF OLD.status = 'active' AND NEW.status = 'blocked' THEN
    v_subject := 'Card Frozen - Alliance Global Bank';
    v_message := 'Your ' || NEW.type || ' card (•••• ' || NEW.card_number_last4 ||
      ') has been frozen. No new transactions can be made with this card until it is unfrozen.';
    v_event_key := NEW.id::text || ':card-frozen:' || NEW.status_version;
  ELSIF OLD.status = 'blocked' AND NEW.status = 'active' THEN
    v_subject := 'Card Unfrozen - Alliance Global Bank';
    v_message := 'Your ' || NEW.type || ' card (•••• ' || NEW.card_number_last4 ||
      ') is now active and ready to use.';
    v_event_key := NEW.id::text || ':card-unfrozen:' || NEW.status_version;
  ELSE
    RETURN NEW;
  END IF;

  SELECT * INTO v_customer FROM customers WHERE id = NEW.customer_id;
  IF NOT FOUND THEN RETURN NEW; END IF;
  PERFORM queue_email_event(v_customer.email, v_subject, v_message, v_event_key);
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION enqueue_declined_card_email() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_customer customers%ROWTYPE;
BEGIN
  -- A customer deletion cascades to cards; only an explicit card deletion is a decline.
  IF pg_trigger_depth() > 1 OR OLD.status <> 'pending' THEN RETURN OLD; END IF;
  SELECT * INTO v_customer FROM customers WHERE id = OLD.customer_id;
  IF NOT FOUND THEN RETURN OLD; END IF;
  PERFORM queue_email_event(
    v_customer.email,
    'Card Update - Alliance Global Bank',
    'Your ' || OLD.type || ' card request has been declined. Please contact Alliance Global Bank for more information.',
    OLD.id::text || ':card-declined'
  );
  RETURN OLD;
END;
$$;

CREATE OR REPLACE FUNCTION enqueue_customer_status_email() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_subject text;
  v_message text;
BEGIN
  IF OLD.status = NEW.status OR NEW.status NOT IN ('frozen', 'active', 'closed') THEN RETURN NEW; END IF;
  IF NEW.status = 'frozen' THEN
    v_subject := 'Account Suspended - Alliance Global Bank';
    v_message := 'Your account has been suspended by Alliance Global Bank administration. Please contact support.';
  ELSIF NEW.status = 'active' THEN
    v_subject := 'Account Reactivated - Alliance Global Bank';
    v_message := 'Your account has been reactivated. You now have full access to Alliance Global Bank services.';
  ELSE
    v_subject := 'Account Closed - Alliance Global Bank';
    v_message := 'Your Alliance Global Bank account has been closed. Contact support if this was unexpected.';
  END IF;
  PERFORM queue_email_event(
    NEW.email,
    v_subject,
    v_message,
    NEW.id::text || ':status:' || NEW.status || ':' || NEW.alert_version
  );
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION enqueue_customer_password_email() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF OLD.password_hash IS NOT DISTINCT FROM NEW.password_hash THEN RETURN NEW; END IF;
  PERFORM queue_email_event(
    NEW.email,
    'Password Security Alert - Alliance Global Bank',
    'Your Alliance Global Bank account password has been changed successfully. If you did not make this change, please contact our support team immediately at contact@aglobalbank.com or call +1 (934) 203-2652.',
    NEW.id::text || ':password-changed:' || NEW.alert_version
  );
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION enqueue_customer_profile_email() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF OLD.profile_picture IS NOT DISTINCT FROM NEW.profile_picture THEN RETURN NEW; END IF;
  PERFORM queue_email_event(
    NEW.email,
    'Profile Updated - Alliance Global Bank',
    'Your Alliance Global Bank profile picture has been updated. If you did not make this change, please contact our support team immediately at contact@aglobalbank.com or call +1 (934) 203-2652.',
    NEW.id::text || ':profile-updated:' || NEW.alert_version
  );
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION enqueue_transaction_deleted_email() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_account accounts%ROWTYPE;
  v_customer customers%ROWTYPE;
BEGIN
  -- Avoid sending one email per ledger row when an entire account is deleted.
  IF pg_trigger_depth() > 1 THEN RETURN OLD; END IF;
  SELECT * INTO v_account FROM accounts WHERE id = OLD.account_id;
  IF NOT FOUND THEN RETURN OLD; END IF;
  SELECT * INTO v_customer FROM customers WHERE id = v_account.customer_id;
  IF NOT FOUND THEN RETURN OLD; END IF;

  PERFORM queue_email_event(
    v_customer.email,
    'Transaction Removed - Alliance Global Bank',
    'The ' || OLD.type || ' transaction of ' || format_usd_amount(OLD.amount) || ' from account (•••• ' ||
      right(v_account.account_number, 4) || ') has been removed from your transaction history. If you did not request this change, contact support immediately.',
    OLD.id::text || ':transaction-deleted'
  );
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS customers_queue_password_email ON customers;
CREATE TRIGGER customers_queue_password_email
AFTER UPDATE OF password_hash ON customers
FOR EACH ROW EXECUTE FUNCTION enqueue_customer_password_email();

DROP TRIGGER IF EXISTS customers_queue_profile_email ON customers;
CREATE TRIGGER customers_queue_profile_email
AFTER UPDATE OF profile_picture ON customers
FOR EACH ROW EXECUTE FUNCTION enqueue_customer_profile_email();

DROP TRIGGER IF EXISTS transactions_queue_deleted_email ON transactions;
CREATE TRIGGER transactions_queue_deleted_email
AFTER DELETE ON transactions
FOR EACH ROW EXECUTE FUNCTION enqueue_transaction_deleted_email();

DROP FUNCTION IF EXISTS save_security_codes(uuid, jsonb);
CREATE FUNCTION save_security_codes(
  p_customer_id uuid,
  p_sections jsonb
) RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_index integer;
  v_section jsonb;
  v_customer customers%ROWTYPE;
  v_event_key text := gen_random_uuid()::text;
BEGIN
  SELECT * INTO v_customer FROM customers WHERE id = p_customer_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Customer not found'; END IF;
  IF jsonb_typeof(p_sections) <> 'array' OR jsonb_array_length(p_sections) <> 4 THEN
    RAISE EXCEPTION 'Exactly four security code sections are required';
  END IF;

  FOR v_index IN 0..3 LOOP
    v_section := p_sections -> v_index;
    IF NULLIF(trim(v_section ->> 'writeup'), '') IS NULL OR (v_section ->> 'code_digits') !~ '^[0-9]{4}$' THEN
      RAISE EXCEPTION 'Section % requires a writeup and a four-digit code', v_index + 1;
    END IF;
    INSERT INTO security_codes (customer_id, section_number, writeup, code_digits)
    VALUES (p_customer_id, v_index + 1, trim(v_section ->> 'writeup'), v_section ->> 'code_digits')
    ON CONFLICT (customer_id, section_number) DO UPDATE
    SET writeup = EXCLUDED.writeup,
        code_digits = EXCLUDED.code_digits;
  END LOOP;

  PERFORM queue_email_event(
    v_customer.email,
    'Security Codes Updated - Alliance Global Bank',
    'Your Alliance Global Bank transfer security codes have been updated by administration. If you did not expect this change, please contact support immediately at contact@aglobalbank.com or call +1 (934) 203-2652.',
    v_event_key
  );
  RETURN v_event_key;
END;
$$;

GRANT EXECUTE ON FUNCTION save_security_codes(uuid, jsonb) TO anon, authenticated;
