-- Transactional outbox triggers. Business changes and their alert rows commit in
-- the same database transaction, so a browser crash cannot lose a queued alert.

CREATE OR REPLACE FUNCTION enqueue_application_emails() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM queue_email_event(
    NEW.email,
    'Application Received - Alliance Global Bank',
    'Thank you for applying to Alliance Global Bank, ' || NEW.full_name || '. Your ' || NEW.account_type ||
      ' account application has been received and is pending review. We will email you once a decision has been made.',
    NEW.id::text || ':application-received'
  );
  PERFORM queue_email_event(
    '__ADMIN__',
    'New Account Application - Alliance Global Bank',
    'A new ' || NEW.account_type || ' account application was submitted by ' || NEW.full_name ||
      ' (' || NEW.email || '). Phone: ' || NEW.phone || '. Address: ' || NEW.address || '.',
    NEW.id::text || ':application-admin-alert'
  );
  RETURN NEW;
END;
$$;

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
    '__ADMIN__',
    'New Customer Message - Alliance Global Bank',
    'A customer sent a new support message: ' || left(NEW.body, 1000) || chr(10) || chr(10) ||
      'Customer: ' || v_customer.full_name || ' (' || v_customer.email || ')',
    NEW.id::text
  );
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION enqueue_transaction_email() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_account accounts%ROWTYPE;
  v_customer customers%ROWTYPE;
  v_subject text;
  v_message text;
BEGIN
  SELECT * INTO v_account FROM accounts WHERE id = NEW.account_id;
  IF NOT FOUND THEN RETURN NEW; END IF;
  SELECT * INTO v_customer FROM customers WHERE id = v_account.customer_id;
  IF NOT FOUND OR NEW.amount IS NULL OR NEW.amount <= 0 THEN RETURN NEW; END IF;

  -- Approval and disbursement emails are queued by their lifecycle triggers.
  IF NEW.narration = 'Loan disbursement' OR NEW.description = 'Initial deposit' THEN RETURN NEW; END IF;
  -- Crypto swaps queue their dedicated asset-to-asset alert inside trade_crypto.
  IF NEW.description LIKE 'Swapped %' AND NEW.counterparty = 'AGB Crypto' THEN RETURN NEW; END IF;
  -- A self-transfer creates a matching deposit row; only the source outflow alerts.
  IF NEW.type = 'deposit' AND NEW.counterparty = 'Self transfer' AND NEW.description LIKE 'Received from %' THEN
    RETURN NEW;
  END IF;

  IF NEW.description LIKE 'Bought %' OR NEW.description LIKE 'Sold %' THEN
    v_subject := 'Crypto Transaction Alert - Alliance Global Bank';
    v_message := NEW.description || ' valued at ' || format_usd_amount(NEW.amount) || '.';
  ELSIF NEW.description LIKE 'Transfer to savings:%' THEN
    v_subject := 'Savings Account Alert - Alliance Global Bank';
    v_message := 'A transfer of ' || format_usd_amount(NEW.amount) || ' was made to savings. ' ||
      coalesce(NEW.narration, NEW.description, '');
  ELSIF NEW.type = 'payment' AND NEW.description LIKE '% payment — %' THEN
    v_subject := 'Bill Payment Alert - Alliance Global Bank';
    v_message := format_usd_amount(NEW.amount) || ' paid for ' || NEW.description || '. Description: ' ||
      coalesce(NULLIF(NEW.narration, ''), NEW.description, '') || '.';
  ELSIF NEW.counterparty = 'Alliance Global Bank Admin' THEN
    v_subject := CASE WHEN NEW.type = 'deposit' THEN 'Credit' ELSE 'Debit' END || ' Alert - Alliance Global Bank';
    v_message := format_usd_amount(NEW.amount) || ' has been ' ||
      CASE WHEN NEW.type = 'deposit' THEN 'credited to' ELSE 'debited from' END ||
      ' your account (•••• ' || right(v_account.account_number, 4) || '). Description: ' ||
      coalesce(NULLIF(NEW.description, ''), 'N/A') || '.';
  ELSIF NEW.type = 'deposit' THEN
    v_subject := 'Deposit Alert - Alliance Global Bank';
    v_message := format_usd_amount(NEW.amount) || ' has been added to your account (•••• ' ||
      right(v_account.account_number, 4) || ').';
  ELSIF NEW.type = 'transfer' THEN
    v_subject := 'Transfer Alert - Alliance Global Bank';
    v_message := format_usd_amount(NEW.amount) || ' has been sent to ' || coalesce(NEW.counterparty, 'the recipient') ||
      ' from your account (•••• ' || right(v_account.account_number, 4) || ').';
  ELSIF NEW.type = 'withdrawal' THEN
    v_subject := 'Withdrawal Alert - Alliance Global Bank';
    v_message := format_usd_amount(NEW.amount) || ' has been withdrawn from your account (•••• ' ||
      right(v_account.account_number, 4) || ').';
  ELSE
    v_subject := 'Transaction Alert - Alliance Global Bank';
    v_message := format_usd_amount(NEW.amount) || ' transaction completed on account (•••• ' ||
      right(v_account.account_number, 4) || ').';
  END IF;

  IF NULLIF(trim(NEW.narration), '') IS NOT NULL THEN
    v_message := v_message || ' Narration: ' || NEW.narration;
  END IF;

  PERFORM queue_email_event(v_customer.email, v_subject, v_message, NEW.id::text);
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION enqueue_application_decision_email() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_subject text;
  v_message text;
BEGIN
  IF OLD.status = NEW.status OR NEW.status NOT IN ('approved', 'rejected') THEN RETURN NEW; END IF;
  IF NEW.status = 'approved' THEN
    v_subject := 'Account Approved - Alliance Global Bank';
    v_message := 'Welcome to Alliance Global Bank! Your ' || NEW.account_type ||
      ' account application has been approved and your account is now active.';
  ELSE
    v_subject := 'Application Update - Alliance Global Bank';
    v_message := 'Your account application has been rejected. Please contact Alliance Global Bank support for assistance.';
  END IF;
  PERFORM queue_email_event(NEW.email, v_subject, v_message, NEW.id::text || ':application-' || NEW.status);
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION enqueue_loan_decision_email() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_customer customers%ROWTYPE;
  v_subject text;
  v_message text;
BEGIN
  IF OLD.status = NEW.status OR NEW.status NOT IN ('approved', 'rejected') THEN RETURN NEW; END IF;
  SELECT * INTO v_customer FROM customers WHERE id = NEW.customer_id;
  IF NOT FOUND THEN RETURN NEW; END IF;
  IF NEW.status = 'approved' THEN
    v_subject := 'Loan Approved - Alliance Global Bank';
    v_message := 'Your loan application for ' || format_usd_amount(NEW.amount) ||
      ' has been approved. Loan terms: ' || NEW.interest_rate || '% APR over ' || NEW.term_months || ' months.';
  ELSE
    v_subject := 'Loan Update - Alliance Global Bank';
    v_message := 'Your loan application for ' || format_usd_amount(NEW.amount) ||
      ' has been declined. Please contact Alliance Global Bank for more information.';
  END IF;
  PERFORM queue_email_event(v_customer.email, v_subject, v_message, NEW.id::text || ':loan-' || NEW.status);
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
BEGIN
  IF OLD.status = NEW.status OR (NEW.status <> 'active' AND NEW.status <> 'declined') THEN RETURN NEW; END IF;
  SELECT * INTO v_customer FROM customers WHERE id = NEW.customer_id;
  IF NOT FOUND THEN RETURN NEW; END IF;
  IF NEW.status = 'active' THEN
    v_subject := 'Card Approved - Alliance Global Bank';
    v_message := 'Your ' || NEW.type || ' card request has been approved. Your card (•••• ' ||
      NEW.card_number_last4 || ') is now active.';
  ELSE
    v_subject := 'Card Update - Alliance Global Bank';
    v_message := 'Your ' || NEW.type || ' card request has been declined. Please contact Alliance Global Bank.';
  END IF;
  PERFORM queue_email_event(v_customer.email, v_subject, v_message, NEW.id::text || ':card-' ||
    CASE WHEN NEW.status = 'active' THEN 'approved' ELSE 'declined' END);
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
  IF OLD.status <> 'pending' THEN RETURN OLD; END IF;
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
  PERFORM queue_email_event(NEW.email, v_subject, v_message, NEW.id::text || ':status:' || NEW.status);
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION enqueue_closed_account_email() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM queue_email_event(
    OLD.email,
    'Account Closed - Alliance Global Bank',
    'Your Alliance Global Bank account has been permanently closed. Contact support if this was unexpected.',
    OLD.id::text || ':account-closed'
  );
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS account_applications_queue_emails ON account_applications;
CREATE TRIGGER account_applications_queue_emails
AFTER INSERT ON account_applications
FOR EACH ROW EXECUTE FUNCTION enqueue_application_emails();

DROP TRIGGER IF EXISTS loans_queue_application_email ON loans;
CREATE TRIGGER loans_queue_application_email
AFTER INSERT ON loans
FOR EACH ROW EXECUTE FUNCTION enqueue_loan_application_email();

DROP TRIGGER IF EXISTS cards_queue_request_email ON cards;
CREATE TRIGGER cards_queue_request_email
AFTER INSERT ON cards
FOR EACH ROW EXECUTE FUNCTION enqueue_card_request_email();

DROP TRIGGER IF EXISTS messages_queue_customer_email ON messages;
CREATE TRIGGER messages_queue_customer_email
AFTER INSERT ON messages
FOR EACH ROW EXECUTE FUNCTION enqueue_customer_message_email();

DROP TRIGGER IF EXISTS transactions_queue_email ON transactions;
CREATE TRIGGER transactions_queue_email
AFTER INSERT ON transactions
FOR EACH ROW EXECUTE FUNCTION enqueue_transaction_email();

DROP TRIGGER IF EXISTS account_applications_queue_decision_email ON account_applications;
CREATE TRIGGER account_applications_queue_decision_email
AFTER UPDATE OF status ON account_applications
FOR EACH ROW EXECUTE FUNCTION enqueue_application_decision_email();

DROP TRIGGER IF EXISTS loans_queue_decision_email ON loans;
CREATE TRIGGER loans_queue_decision_email
AFTER UPDATE OF status ON loans
FOR EACH ROW EXECUTE FUNCTION enqueue_loan_decision_email();

DROP TRIGGER IF EXISTS cards_queue_decision_email ON cards;
CREATE TRIGGER cards_queue_decision_email
AFTER UPDATE OF status ON cards
FOR EACH ROW EXECUTE FUNCTION enqueue_card_decision_email();

DROP TRIGGER IF EXISTS cards_queue_declined_email ON cards;
CREATE TRIGGER cards_queue_declined_email
AFTER DELETE ON cards
FOR EACH ROW EXECUTE FUNCTION enqueue_declined_card_email();

DROP TRIGGER IF EXISTS customers_queue_status_email ON customers;
CREATE TRIGGER customers_queue_status_email
AFTER UPDATE OF status ON customers
FOR EACH ROW EXECUTE FUNCTION enqueue_customer_status_email();

DROP TRIGGER IF EXISTS customers_queue_closed_email ON customers;
CREATE TRIGGER customers_queue_closed_email
AFTER DELETE ON customers
FOR EACH ROW EXECUTE FUNCTION enqueue_closed_account_email();
