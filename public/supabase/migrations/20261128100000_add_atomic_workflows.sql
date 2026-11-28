-- Atomic banking workflows. Each RPC commits all related balance, ledger,
-- savings, bill, crypto, application, or loan changes together.

CREATE OR REPLACE FUNCTION crypto_reference_price(p_symbol text) RETURNS numeric
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT CASE upper(p_symbol)
    WHEN 'USD' THEN 1::numeric
    WHEN 'BTC' THEN 64210.5::numeric
    WHEN 'ETH' THEN 3512.8::numeric
    WHEN 'SOL' THEN 168.2::numeric
    WHEN 'USDC' THEN 1::numeric
    WHEN 'XRP' THEN 0.62::numeric
    WHEN 'ADA' THEN 0.48::numeric
    ELSE NULL::numeric
  END;
$$;

CREATE OR REPLACE FUNCTION assert_active_customer(p_customer_id uuid) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_status text;
BEGIN
  SELECT status INTO v_status FROM customers WHERE id = p_customer_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Customer account not found'; END IF;
  IF v_status <> 'active' THEN RAISE EXCEPTION 'Account is frozen or suspended'; END IF;
END;
$$;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE OR REPLACE FUNCTION format_usd_amount(p_amount numeric) RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT '$' || to_char(round(abs(p_amount), 2), 'FM999,999,999.00');
$$;

CREATE OR REPLACE FUNCTION deterministic_event_uuid(p_event_key text) RETURNS uuid
LANGUAGE plpgsql
SET search_path = public, extensions
AS $$
DECLARE
  v_hex text;
BEGIN
  IF p_event_key ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RETURN lower(p_event_key)::uuid;
  END IF;
  IF p_event_key IS NULL OR length(trim(p_event_key)) = 0 OR length(p_event_key) > 200 THEN
    RETURN gen_random_uuid();
  END IF;
  v_hex := encode(digest(trim(p_event_key), 'sha256'), 'hex');
  RETURN (
    substr(v_hex, 1, 8) || '-' || substr(v_hex, 9, 4) || '-5' || substr(v_hex, 14, 3) ||
    '-a' || substr(v_hex, 18, 3) || '-' || substr(v_hex, 21, 12)
  )::uuid;
END;
$$;

CREATE OR REPLACE FUNCTION queue_email_event(
  p_recipient text,
  p_subject text,
  p_message text,
  p_event_key text
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id uuid;
  v_event_key uuid;
BEGIN
  IF NULLIF(trim(p_recipient), '') IS NULL OR NULLIF(trim(p_subject), '') IS NULL
    OR NULLIF(trim(p_message), '') IS NULL OR NULLIF(trim(p_event_key), '') IS NULL THEN
    RETURN NULL;
  END IF;
  v_event_key := deterministic_event_uuid(p_event_key);
  INSERT INTO email_outbox (event_key, recipient, subject, message, status, attempts)
  VALUES (
    v_event_key,
    trim(p_recipient),
    left(trim(p_subject), 200),
    left(trim(p_message), 10000),
    'pending',
    0
  )
  ON CONFLICT (event_key) DO NOTHING
  RETURNING id INTO v_id;
  IF v_id IS NULL THEN
    SELECT id INTO v_id FROM email_outbox WHERE event_key = v_event_key;
  END IF;
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION adjust_crypto_holding(
  p_customer_id uuid,
  p_symbol text,
  p_delta numeric
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_holding crypto_holdings%ROWTYPE;
  v_new_amount numeric;
BEGIN
  IF p_symbol IS NULL OR upper(p_symbol) = 'USD' OR crypto_reference_price(p_symbol) IS NULL OR p_delta IS NULL OR p_delta = 0 THEN
    RAISE EXCEPTION 'Invalid crypto holding update';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(p_customer_id::text || ':' || upper(p_symbol), 0));
  SELECT * INTO v_holding
  FROM crypto_holdings
  WHERE customer_id = p_customer_id AND symbol = upper(p_symbol)
  FOR UPDATE;

  IF FOUND THEN
    v_new_amount := round(v_holding.amount + p_delta, 8);
    IF v_new_amount < 0 THEN
      RAISE EXCEPTION 'Insufficient crypto balance';
    ELSIF v_new_amount = 0 THEN
      DELETE FROM crypto_holdings WHERE id = v_holding.id;
    ELSE
      UPDATE crypto_holdings SET amount = v_new_amount WHERE id = v_holding.id;
    END IF;
  ELSE
    IF p_delta <= 0 THEN
      RAISE EXCEPTION 'Insufficient crypto balance';
    END IF;
    INSERT INTO crypto_holdings (customer_id, symbol, amount)
    VALUES (p_customer_id, upper(p_symbol), round(p_delta, 8));
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION perform_account_action(
  p_customer_id uuid,
  p_action text,
  p_account_id uuid,
  p_amount numeric,
  p_recipient text DEFAULT '',
  p_narration text DEFAULT '',
  p_destination_account_id uuid DEFAULT NULL,
  p_crypto_symbol text DEFAULT 'BTC',
  p_crypto_price numeric DEFAULT 0,
  p_security_codes text DEFAULT NULL,
  p_transfer_type text DEFAULT 'local'
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_source accounts%ROWTYPE;
  v_destination accounts%ROWTYPE;
  v_new_balance numeric;
  v_transaction_id uuid;
  v_description text;
  v_codes_enabled boolean;
  v_section integer;
BEGIN
  PERFORM assert_active_customer(p_customer_id);
  IF p_amount IS NULL OR p_amount <= 0 OR p_amount <> round(p_amount, 2) THEN
    RAISE EXCEPTION 'Enter a valid amount with at most two decimal places';
  END IF;
  IF p_action = 'transfer' AND p_transfer_type NOT IN ('local', 'international') THEN
    RAISE EXCEPTION 'Invalid transfer type';
  END IF;

  IF p_action IN ('transfer', 'withdraw_account', 'withdraw_crypto') THEN
    SELECT security_codes_enabled INTO v_codes_enabled FROM admin_settings WHERE id = 1;
    IF coalesce(v_codes_enabled, false) THEN
      IF p_security_codes IS NULL OR p_security_codes !~ '^[0-9]{4}:[0-9]{4}:[0-9]{4}:[0-9]{4}$' THEN
        RAISE EXCEPTION 'Enter all four transfer security codes';
      END IF;
      FOR v_section IN 1..4 LOOP
        IF NOT EXISTS (
          SELECT 1 FROM security_codes
          WHERE customer_id = p_customer_id
            AND section_number = v_section
            AND code_digits = split_part(p_security_codes, ':', v_section)
        ) THEN
          RAISE EXCEPTION 'Incorrect security code for section %', v_section;
        END IF;
      END LOOP;
    END IF;
  END IF;

  IF p_action = 'withdraw_account' AND p_destination_account_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(least(p_account_id::text, p_destination_account_id::text), 0));
    PERFORM pg_advisory_xact_lock(hashtextextended(greatest(p_account_id::text, p_destination_account_id::text), 0));
  END IF;

  SELECT * INTO v_source FROM accounts
  WHERE id = p_account_id AND customer_id = p_customer_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Source account not found'; END IF;

  IF p_action = 'add_money' THEN
    v_new_balance := round(v_source.balance + p_amount, 2);
    UPDATE accounts SET balance = v_new_balance WHERE id = v_source.id;
    INSERT INTO transactions (account_id, type, amount, description, narration, counterparty)
    VALUES (v_source.id, 'deposit', p_amount, 'Add money', NULLIF(p_narration, ''), 'Alliance Global Bank')
    RETURNING id INTO v_transaction_id;

  ELSIF p_action = 'transfer' THEN
    IF NULLIF(trim(p_recipient), '') IS NULL THEN RAISE EXCEPTION 'Enter a recipient'; END IF;
    IF v_source.balance < p_amount THEN RAISE EXCEPTION 'Insufficient funds'; END IF;
    v_new_balance := round(v_source.balance - p_amount, 2);
    v_description := CASE WHEN p_transfer_type = 'international'
      THEN 'International transfer to ' || trim(p_recipient)
      ELSE 'Local transfer to ' || trim(p_recipient)
    END;
    UPDATE accounts SET balance = v_new_balance WHERE id = v_source.id;
    INSERT INTO transactions (account_id, type, amount, description, narration, counterparty)
    VALUES (v_source.id, 'transfer', p_amount, v_description, NULLIF(p_narration, ''), trim(p_recipient))
    RETURNING id INTO v_transaction_id;

  ELSIF p_action = 'withdraw_account' THEN
    IF p_destination_account_id IS NULL OR p_destination_account_id = p_account_id THEN
      RAISE EXCEPTION 'Choose a different destination account';
    END IF;
    IF v_source.balance < p_amount THEN RAISE EXCEPTION 'Insufficient funds'; END IF;
    SELECT * INTO v_destination FROM accounts
    WHERE id = p_destination_account_id AND customer_id = p_customer_id
    FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Destination account not found'; END IF;

    UPDATE accounts SET balance = round(balance - p_amount, 2) WHERE id = v_source.id;
    UPDATE accounts SET balance = round(balance + p_amount, 2) WHERE id = v_destination.id;
    INSERT INTO transactions (account_id, type, amount, description, narration, counterparty)
    VALUES (v_source.id, 'withdrawal', p_amount, 'Withdrawal to ' || mask_account(v_destination.account_number), NULLIF(p_narration, ''), 'Self transfer')
    RETURNING id INTO v_transaction_id;
    INSERT INTO transactions (account_id, type, amount, description, narration, counterparty)
    VALUES (v_destination.id, 'deposit', p_amount, 'Received from ' || mask_account(v_source.account_number), NULLIF(p_narration, ''), 'Self transfer');

  ELSIF p_action = 'withdraw_crypto' THEN
    IF v_source.balance < p_amount THEN RAISE EXCEPTION 'Insufficient funds'; END IF;
    IF crypto_reference_price(p_crypto_symbol) IS NULL THEN RAISE EXCEPTION 'Unsupported crypto asset'; END IF;
    UPDATE accounts SET balance = round(balance - p_amount, 2) WHERE id = v_source.id;
    INSERT INTO transactions (account_id, type, amount, description, narration, counterparty)
    VALUES (v_source.id, 'withdrawal', p_amount, 'Withdrawal to crypto (' || upper(p_crypto_symbol) || ')', NULLIF(p_narration, ''), 'AGB Crypto')
    RETURNING id INTO v_transaction_id;
    PERFORM adjust_crypto_holding(p_customer_id, p_crypto_symbol, p_amount / crypto_reference_price(p_crypto_symbol));

  ELSE
    RAISE EXCEPTION 'Unsupported account action';
  END IF;

  SELECT balance INTO v_new_balance FROM accounts WHERE id = v_source.id;
  RETURN jsonb_build_object('balance', v_new_balance, 'transaction_id', v_transaction_id);
END;
$$;

CREATE OR REPLACE FUNCTION mask_account(p_account_number text) RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT '•••• ' || right(p_account_number, 4);
$$;

CREATE OR REPLACE FUNCTION pay_bill(
  p_customer_id uuid,
  p_account_id uuid,
  p_bill_type text,
  p_provider text,
  p_meter_or_account text,
  p_amount numeric,
  p_narration text DEFAULT ''
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_account accounts%ROWTYPE;
  v_bill_id uuid;
  v_transaction_id uuid;
BEGIN
  PERFORM assert_active_customer(p_customer_id);
  IF p_amount IS NULL OR p_amount <= 0 OR p_amount <> round(p_amount, 2) THEN
    RAISE EXCEPTION 'Enter a valid amount with at most two decimal places';
  END IF;
  IF p_bill_type NOT IN ('electricity', 'tv') THEN RAISE EXCEPTION 'Invalid bill type'; END IF;
  IF NULLIF(trim(p_provider), '') IS NULL OR NULLIF(trim(p_meter_or_account), '') IS NULL THEN
    RAISE EXCEPTION 'Provider and meter/account number are required';
  END IF;

  SELECT * INTO v_account FROM accounts WHERE id = p_account_id AND customer_id = p_customer_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Source account not found'; END IF;
  IF v_account.balance < p_amount THEN RAISE EXCEPTION 'Insufficient funds'; END IF;

  UPDATE accounts SET balance = round(balance - p_amount, 2) WHERE id = v_account.id;
  INSERT INTO transactions (account_id, type, amount, description, narration, counterparty)
  VALUES (v_account.id, 'payment', p_amount, p_bill_type || ' payment — ' || trim(p_provider), NULLIF(p_narration, ''), trim(p_provider))
  RETURNING id INTO v_transaction_id;
  INSERT INTO bill_payments (customer_id, account_id, bill_type, provider, meter_or_account, amount, status, narration)
  VALUES (p_customer_id, v_account.id, p_bill_type, trim(p_provider), trim(p_meter_or_account), p_amount, 'completed', NULLIF(p_narration, ''))
  RETURNING id INTO v_bill_id;

  RETURN jsonb_build_object('bill_id', v_bill_id, 'transaction_id', v_transaction_id, 'balance', round(v_account.balance - p_amount, 2));
END;
$$;

CREATE OR REPLACE FUNCTION open_savings_account(
  p_customer_id uuid,
  p_source_account_id uuid,
  p_name text,
  p_interest_rate numeric,
  p_deposit numeric
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_account accounts%ROWTYPE;
  v_savings_id uuid;
  v_transaction_id uuid;
BEGIN
  PERFORM assert_active_customer(p_customer_id);
  IF NULLIF(trim(p_name), '') IS NULL THEN RAISE EXCEPTION 'Enter a savings name'; END IF;
  IF p_deposit IS NULL OR p_deposit <= 0 OR p_deposit <> round(p_deposit, 2) THEN
    RAISE EXCEPTION 'Enter a valid deposit with at most two decimal places';
  END IF;
  IF p_interest_rate IS NULL OR p_interest_rate <= 0 THEN RAISE EXCEPTION 'Invalid interest rate'; END IF;

  SELECT * INTO v_account FROM accounts WHERE id = p_source_account_id AND customer_id = p_customer_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Source account not found'; END IF;
  IF v_account.balance < p_deposit THEN RAISE EXCEPTION 'Insufficient funds'; END IF;

  UPDATE accounts SET balance = round(balance - p_deposit, 2) WHERE id = v_account.id;
  INSERT INTO savings_accounts (customer_id, name, balance, interest_rate)
  VALUES (p_customer_id, trim(p_name), p_deposit, p_interest_rate)
  RETURNING id INTO v_savings_id;
  INSERT INTO transactions (account_id, type, amount, description, narration, counterparty)
  VALUES (v_account.id, 'withdrawal', p_deposit, 'Transfer to savings: ' || trim(p_name), 'Savings deposit to ' || trim(p_name) || ' (' || p_interest_rate || '% APY)', 'AGB Savings')
  RETURNING id INTO v_transaction_id;

  RETURN jsonb_build_object('savings_id', v_savings_id, 'transaction_id', v_transaction_id, 'balance', round(v_account.balance - p_deposit, 2));
END;
$$;

CREATE OR REPLACE FUNCTION trade_crypto(
  p_customer_id uuid,
  p_from_symbol text,
  p_to_symbol text,
  p_amount numeric,
  p_from_price numeric,
  p_to_price numeric
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_from text := upper(p_from_symbol);
  v_to text := upper(p_to_symbol);
  v_from_price numeric;
  v_to_price numeric;
  v_account accounts%ROWTYPE;
  v_usd_amount numeric;
  v_received_amount numeric;
  v_transaction_id uuid;
  v_alert_event_key text := gen_random_uuid()::text;
  v_customer_email text;
BEGIN
  PERFORM assert_active_customer(p_customer_id);
  IF v_from = v_to THEN RAISE EXCEPTION 'Choose two different assets'; END IF;
  IF v_from NOT IN ('USD', 'BTC', 'ETH', 'SOL', 'USDC', 'XRP', 'ADA') OR v_to NOT IN ('USD', 'BTC', 'ETH', 'SOL', 'USDC', 'XRP', 'ADA') THEN
    RAISE EXCEPTION 'Unsupported crypto asset';
  END IF;
  IF p_amount IS NULL OR p_amount <= 0 THEN RAISE EXCEPTION 'Enter a valid amount'; END IF;

  v_from_price := crypto_reference_price(v_from);
  v_to_price := crypto_reference_price(v_to);
  IF v_from_price IS NULL OR v_to_price IS NULL THEN RAISE EXCEPTION 'Unsupported crypto asset'; END IF;
  IF p_from_price IS DISTINCT FROM v_from_price OR p_to_price IS DISTINCT FROM v_to_price THEN
    RAISE EXCEPTION 'Crypto prices changed. Refresh and try again.';
  END IF;

  v_usd_amount := CASE WHEN v_from = 'USD' THEN round(p_amount, 2) ELSE round(p_amount * v_from_price, 2) END;
  v_received_amount := CASE WHEN v_to = 'USD' THEN v_usd_amount ELSE round(v_usd_amount / v_to_price, 8) END;
  IF v_usd_amount <= 0 OR v_received_amount <= 0 THEN RAISE EXCEPTION 'Trade amount is too small'; END IF;

  SELECT * INTO v_account FROM accounts
  WHERE customer_id = p_customer_id
  ORDER BY CASE WHEN type = 'checking' THEN 0 ELSE 1 END, created_at ASC
  LIMIT 1
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'No account is available for this trade'; END IF;

  IF v_from <> 'USD' AND v_to <> 'USD' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(p_customer_id::text || ':' || least(v_from, v_to), 0));
    PERFORM pg_advisory_xact_lock(hashtextextended(p_customer_id::text || ':' || greatest(v_from, v_to), 0));
  END IF;

  IF v_from = 'USD' THEN
    IF v_account.balance < v_usd_amount THEN RAISE EXCEPTION 'Insufficient USD balance'; END IF;
    UPDATE accounts SET balance = round(balance - v_usd_amount, 2) WHERE id = v_account.id;
    INSERT INTO transactions (account_id, type, amount, description, narration, counterparty)
    VALUES (v_account.id, 'payment', v_usd_amount, 'Bought ' || v_to, 'Crypto purchase: ' || v_to, 'AGB Crypto')
    RETURNING id INTO v_transaction_id;
    v_alert_event_key := v_transaction_id::text;
    PERFORM adjust_crypto_holding(p_customer_id, v_to, v_received_amount);
  ELSIF v_to = 'USD' THEN
    PERFORM adjust_crypto_holding(p_customer_id, v_from, -p_amount);
    UPDATE accounts SET balance = round(balance + v_usd_amount, 2) WHERE id = v_account.id;
    INSERT INTO transactions (account_id, type, amount, description, narration, counterparty)
    VALUES (v_account.id, 'deposit', v_usd_amount, 'Sold ' || v_from, 'Crypto sale: ' || v_from, 'AGB Crypto')
    RETURNING id INTO v_transaction_id;
    v_alert_event_key := v_transaction_id::text;
  ELSE
    PERFORM adjust_crypto_holding(p_customer_id, v_from, -p_amount);
    PERFORM adjust_crypto_holding(p_customer_id, v_to, v_received_amount);
    INSERT INTO transactions (account_id, type, amount, description, narration, counterparty)
    VALUES (v_account.id, 'transfer', v_usd_amount, 'Swapped ' || v_from || ' to ' || v_to, 'Crypto swap: ' || v_from || ' to ' || v_to, 'AGB Crypto')
    RETURNING id INTO v_transaction_id;
    v_alert_event_key := v_transaction_id::text;
    SELECT email INTO v_customer_email FROM customers WHERE id = p_customer_id;
    PERFORM queue_email_event(
      v_customer_email,
      'Crypto Transaction Alert - Alliance Global Bank',
      'Swapped ' || v_from || ' to ' || v_to || '. Value: ' || format_usd_amount(v_usd_amount) || '.',
      v_alert_event_key
    );
  END IF;

  RETURN jsonb_build_object(
    'usd_amount', v_usd_amount,
    'received_amount', v_received_amount,
    'asset', v_to,
    'transaction_id', v_transaction_id,
    'alert_event_key', v_alert_event_key
  );
END;
$$;

CREATE OR REPLACE FUNCTION apply_for_loan(
  p_customer_id uuid,
  p_amount numeric,
  p_interest_rate numeric,
  p_term_months integer
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_loan_id uuid;
BEGIN
  PERFORM assert_active_customer(p_customer_id);
  IF p_amount IS NULL OR p_amount <= 0 OR p_interest_rate IS NULL OR p_interest_rate <= 0 OR p_term_months IS NULL OR p_term_months <= 0 THEN
    RAISE EXCEPTION 'Invalid loan application';
  END IF;
  INSERT INTO loans (customer_id, amount, interest_rate, term_months, status)
  VALUES (p_customer_id, p_amount, p_interest_rate, p_term_months, 'pending')
  RETURNING id INTO v_loan_id;
  RETURN v_loan_id;
END;
$$;

CREATE OR REPLACE FUNCTION order_payment_card(
  p_customer_id uuid,
  p_account_id uuid,
  p_card_type text,
  p_last4 text
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_card_id uuid;
  v_now timestamptz := now();
BEGIN
  PERFORM assert_active_customer(p_customer_id);
  IF p_card_type NOT IN ('debit', 'credit', 'virtual') THEN RAISE EXCEPTION 'Invalid card type'; END IF;
  IF p_last4 !~ '^[0-9]{4}$' THEN RAISE EXCEPTION 'Invalid card number'; END IF;
  IF NOT EXISTS (SELECT 1 FROM accounts WHERE id = p_account_id AND customer_id = p_customer_id) THEN
    RAISE EXCEPTION 'Linked account not found';
  END IF;
  INSERT INTO cards (customer_id, account_id, card_number_last4, card_holder, expiry_month, expiry_year, type, status)
  SELECT p_customer_id, p_account_id, p_last4, upper(full_name), extract(month from v_now)::int, (extract(year from v_now)::int + 4), p_card_type, 'pending'
  FROM customers WHERE id = p_customer_id
  RETURNING id INTO v_card_id;
  IF v_card_id IS NULL THEN RAISE EXCEPTION 'Customer not found'; END IF;
  RETURN v_card_id;
END;
$$;

CREATE OR REPLACE FUNCTION approve_account_application(p_application_id uuid) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_app account_applications%ROWTYPE;
  v_customer_id uuid;
  v_account_id uuid;
  v_card_id uuid;
  v_account_number text;
  v_now timestamptz := now();
BEGIN
  SELECT * INTO v_app FROM account_applications WHERE id = p_application_id AND status = 'pending' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'This application is no longer pending'; END IF;
  IF NULLIF(trim(v_app.identity_document_path), '') IS NULL
    OR NULLIF(trim(v_app.identity_document_name), '') IS NULL
    OR v_app.identity_document_mime_type NOT IN ('image/jpeg', 'image/png', 'application/pdf')
    OR coalesce(v_app.identity_document_size, 0) <= 0
    OR coalesce(v_app.identity_document_size, 0) > 5242880
    OR v_app.identity_document_uploaded_at IS NULL THEN
    RAISE EXCEPTION 'A valid identity document is required before approval';
  END IF;
  IF EXISTS (SELECT 1 FROM customers WHERE email = lower(v_app.email)) THEN
    RAISE EXCEPTION 'A customer with this email already exists';
  END IF;

  INSERT INTO customers (email, full_name, password_hash, status)
  VALUES (lower(v_app.email), v_app.full_name, v_app.password_hash, 'active')
  RETURNING id INTO v_customer_id;

  LOOP
    v_account_number := lpad(floor(random() * 1000000000000)::bigint::text, 12, '0');
    EXIT WHEN NOT EXISTS (SELECT 1 FROM accounts WHERE account_number = v_account_number);
  END LOOP;

  INSERT INTO accounts (customer_id, account_number, type, balance)
  VALUES (v_customer_id, v_account_number, v_app.account_type, v_app.initial_deposit)
  RETURNING id INTO v_account_id;

  INSERT INTO transactions (account_id, type, amount, description, counterparty)
  VALUES (v_account_id, 'deposit', v_app.initial_deposit, 'Initial deposit', 'Alliance Global Bank');

  INSERT INTO cards (customer_id, account_id, card_number_last4, card_holder, expiry_month, expiry_year, type, status)
  VALUES (v_customer_id, v_account_id, lpad(floor(random() * 10000)::int::text, 4, '0'), upper(v_app.full_name), extract(month from v_now)::int, (extract(year from v_now)::int + 4), 'debit', 'active')
  RETURNING id INTO v_card_id;

  UPDATE account_applications SET status = 'approved' WHERE id = p_application_id;
  RETURN jsonb_build_object('customer_id', v_customer_id, 'account_id', v_account_id, 'card_id', v_card_id, 'account_number', v_account_number);
END;
$$;

CREATE OR REPLACE FUNCTION approve_loan_application(p_loan_id uuid) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_loan loans%ROWTYPE;
  v_account accounts%ROWTYPE;
  v_transaction_id uuid;
BEGIN
  SELECT * INTO v_loan FROM loans WHERE id = p_loan_id AND status = 'pending' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'This loan is no longer pending'; END IF;
  IF v_loan.amount IS NULL OR v_loan.amount <= 0 THEN RAISE EXCEPTION 'The loan amount is invalid'; END IF;

  SELECT * INTO v_account FROM accounts
  WHERE customer_id = v_loan.customer_id
  ORDER BY created_at ASC
  LIMIT 1
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'No account is available for disbursement'; END IF;

  UPDATE accounts SET balance = round(balance + v_loan.amount, 2) WHERE id = v_account.id;
  INSERT INTO transactions (account_id, type, amount, description, narration, counterparty)
  VALUES (v_account.id, 'deposit', v_loan.amount, 'Loan approved - ' || v_loan.interest_rate || '% APR, ' || v_loan.term_months || ' months', 'Loan disbursement', 'Alliance Global Bank')
  RETURNING id INTO v_transaction_id;
  UPDATE loans SET status = 'approved' WHERE id = p_loan_id;

  RETURN jsonb_build_object('account_id', v_account.id, 'transaction_id', v_transaction_id, 'balance', round(v_account.balance + v_loan.amount, 2));
END;
$$;

CREATE OR REPLACE FUNCTION admin_adjust_balance(
  p_account_id uuid,
  p_amount numeric,
  p_description text,
  p_created_at timestamptz DEFAULT now()
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_account accounts%ROWTYPE;
  v_new_balance numeric;
  v_transaction_id uuid;
BEGIN
  IF p_amount IS NULL OR p_amount = 0 OR p_amount <> round(p_amount, 2) THEN RAISE EXCEPTION 'Enter a valid amount'; END IF;
  SELECT * INTO v_account FROM accounts WHERE id = p_account_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Account not found'; END IF;
  v_new_balance := round(v_account.balance + p_amount, 2);
  IF v_new_balance < 0 THEN RAISE EXCEPTION 'Insufficient funds'; END IF;
  UPDATE accounts SET balance = v_new_balance WHERE id = v_account.id;
  INSERT INTO transactions (account_id, type, amount, description, narration, counterparty, created_at)
  VALUES (p_account_id, CASE WHEN p_amount > 0 THEN 'deposit' ELSE 'withdrawal' END, abs(p_amount), NULLIF(p_description, ''), p_description, 'Alliance Global Bank Admin', p_created_at)
  RETURNING id INTO v_transaction_id;
  RETURN jsonb_build_object('balance', v_new_balance, 'transaction_id', v_transaction_id);
END;
$$;

CREATE OR REPLACE FUNCTION save_security_codes(
  p_customer_id uuid,
  p_sections jsonb
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_index integer;
  v_section jsonb;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM customers WHERE id = p_customer_id) THEN
    RAISE EXCEPTION 'Customer not found';
  END IF;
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
END;
$$;

GRANT EXECUTE ON FUNCTION crypto_reference_price(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION adjust_crypto_holding(uuid, text, numeric) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION perform_account_action(uuid, text, uuid, numeric, text, text, uuid, text, numeric, text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION pay_bill(uuid, uuid, text, text, text, numeric, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION open_savings_account(uuid, uuid, text, numeric, numeric) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION trade_crypto(uuid, text, text, numeric, numeric, numeric) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION apply_for_loan(uuid, numeric, numeric, integer) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION order_payment_card(uuid, uuid, text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION approve_account_application(uuid) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION approve_loan_application(uuid) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION admin_adjust_balance(uuid, numeric, text, timestamptz) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION save_security_codes(uuid, jsonb) TO anon, authenticated;
