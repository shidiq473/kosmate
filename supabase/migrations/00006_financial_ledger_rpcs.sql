-- Migration: 00006_financial_ledger_rpcs.sql
-- KosMate v1.2 — RPC Finansial #7-#14 dengan advisory lock household, Conditional Blocking,
-- idempotency, immutability, dan audit logging tanpa PII.

-- ---------------------------------------------------------------------------
-- Helper internal validasi & penyisipan expense_shares (dipanggil di bawah lock)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.insert_validated_expense_shares(
  p_expense_id UUID,
  p_household_id UUID,
  p_amount BIGINT,
  p_split_method public.split_method_type,
  p_shares JSONB
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_max BIGINT := private.max_transaction_amount_idr();
  v_count INTEGER;
  v_distinct_count INTEGER;
  v_sum_shares BIGINT;
  v_sum_bps BIGINT;
  v_item JSONB;
  v_user_id UUID;
  v_share_amount BIGINT;
  v_bps INTEGER;
BEGIN
  IF p_shares IS NULL OR pg_catalog.jsonb_typeof(p_shares) <> 'array' THEN
    RAISE EXCEPTION 'INVALID_SHARES_PAYLOAD';
  END IF;

  v_count := pg_catalog.jsonb_array_length(p_shares);
  IF v_count < 1 THEN
    RAISE EXCEPTION 'INVALID_SHARES_PAYLOAD';
  END IF;

  SELECT COUNT(DISTINCT (item ->> 'user_id'))::INTEGER
  INTO v_distinct_count
  FROM pg_catalog.jsonb_array_elements(p_shares) AS item;

  IF v_distinct_count <> v_count THEN
    RAISE EXCEPTION 'DUPLICATE_SHARE_PARTICIPANT';
  END IF;

  v_sum_shares := 0;
  v_sum_bps := 0;

  FOR v_item IN SELECT pg_catalog.jsonb_array_elements(p_shares)
  LOOP
    IF (v_item ->> 'user_id') IS NULL OR (v_item ->> 'share_amount') IS NULL THEN
      RAISE EXCEPTION 'INVALID_SHARES_PAYLOAD';
    END IF;

    v_user_id := (v_item ->> 'user_id')::UUID;
    v_share_amount := (v_item ->> 'share_amount')::BIGINT;

    IF v_share_amount < 0 OR v_share_amount > v_max THEN
      RAISE EXCEPTION 'AMOUNT_OUT_OF_RANGE';
    END IF;

    IF NOT EXISTS (
      SELECT 1
      FROM public.household_members hm
      WHERE hm.household_id = p_household_id
        AND hm.user_id = v_user_id
        AND hm.status = 'active'
    ) THEN
      RAISE EXCEPTION 'INVALID_SHARE_PARTICIPANT';
    END IF;

    IF p_split_method = 'percentage' THEN
      IF (v_item ->> 'percentage_bps') IS NULL THEN
        RAISE EXCEPTION 'PERCENTAGE_SUM_INVALID';
      END IF;
      v_bps := (v_item ->> 'percentage_bps')::INTEGER;
      IF v_bps < 0 OR v_bps > 10000 THEN
        RAISE EXCEPTION 'PERCENTAGE_SUM_INVALID';
      END IF;
      v_sum_bps := v_sum_bps + v_bps;
    ELSE
      IF (v_item ->> 'percentage_bps') IS NOT NULL THEN
        v_bps := (v_item ->> 'percentage_bps')::INTEGER;
        IF v_bps < 0 OR v_bps > 10000 THEN
          RAISE EXCEPTION 'PERCENTAGE_SUM_INVALID';
        END IF;
      ELSE
        v_bps := NULL;
      END IF;
    END IF;

    v_sum_shares := v_sum_shares + v_share_amount;

    INSERT INTO public.expense_shares (expense_id, household_id, user_id, share_amount, percentage_bps)
    VALUES (p_expense_id, p_household_id, v_user_id, v_share_amount, v_bps);
  END LOOP;

  IF v_sum_shares <> p_amount THEN
    RAISE EXCEPTION 'SHARE_SUM_MISMATCH';
  END IF;

  IF p_split_method = 'percentage' AND v_sum_bps <> 10000 THEN
    RAISE EXCEPTION 'PERCENTAGE_SUM_INVALID';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION private.insert_validated_expense_shares(uuid, uuid, bigint, public.split_method_type, jsonb) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- RPC #7: create_expense_with_shares (Conditional Blocking vs pending settlements)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_expense_with_shares(
  p_household_id UUID,
  p_title TEXT,
  p_category public.expense_category,
  p_amount BIGINT,
  p_paid_by UUID,
  p_split_method public.split_method_type,
  p_expense_date DATE,
  p_notes TEXT,
  p_shares JSONB
)
RETURNS TABLE(expense_id UUID, version INTEGER)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_max BIGINT := private.max_transaction_amount_idr();
  v_title TEXT;
  v_today DATE;
  v_expense_id UUID := pg_catalog.gen_random_uuid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;

  PERFORM private.acquire_household_ledger_lock(p_household_id);

  IF NOT private.is_household_member(p_household_id) THEN
    RAISE EXCEPTION 'FORBIDDEN_NOT_MEMBER';
  END IF;

  v_title := pg_catalog.btrim(COALESCE(p_title, ''));
  IF pg_catalog.char_length(v_title) < 2 OR pg_catalog.char_length(v_title) > 150 THEN
    RAISE EXCEPTION 'INVALID_EXPENSE_TITLE';
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 OR p_amount > v_max THEN
    RAISE EXCEPTION 'AMOUNT_OUT_OF_RANGE';
  END IF;

  v_today := private.today_in_household_tz(p_household_id);
  IF p_expense_date IS NULL OR p_expense_date > (v_today + 1) THEN
    RAISE EXCEPTION 'ACCOUNTING_DATE_TOO_FAR_IN_FUTURE';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.household_members hm
    WHERE hm.household_id = p_household_id
      AND hm.user_id = p_paid_by
      AND hm.status = 'active'
  ) THEN
    RAISE EXCEPTION 'INVALID_PAID_BY_MEMBER';
  END IF;

  INSERT INTO public.expenses (
    id, household_id, title, category, amount, paid_by, split_method,
    expense_date, notes, status, version, root_expense_id, created_by
  )
  VALUES (
    v_expense_id, p_household_id, v_title, p_category, p_amount, p_paid_by, p_split_method,
    p_expense_date, NULLIF(pg_catalog.btrim(COALESCE(p_notes, '')), ''), 'active', 1, v_expense_id, v_uid
  );

  PERFORM private.insert_validated_expense_shares(
    v_expense_id, p_household_id, p_amount, p_split_method, p_shares
  );

  -- Decision B: Conditional Blocking (atomic rollback bila melanggar reservasi pending)
  PERFORM private.assert_no_pending_settlement_conflict(p_household_id);

  INSERT INTO public.audit_logs (household_id, actor_id, action, entity_type, entity_id, after_state)
  VALUES (
    p_household_id,
    v_uid,
    'expense.created',
    'expense',
    v_expense_id,
    pg_catalog.jsonb_build_object(
      'title', v_title,
      'category', p_category,
      'amount', p_amount::TEXT,
      'paid_by', p_paid_by,
      'split_method', p_split_method,
      'expense_date', p_expense_date,
      'version', 1
    )
  );

  RETURN QUERY SELECT v_expense_id, 1;
END;
$$;

-- ---------------------------------------------------------------------------
-- RPC #8: amend_expense_with_shares
-- Urutan wajib: (1) insert v+1 active, (2) insert shares baru,
-- (3) update lama jadi superseded, (4) assert_no_pending_settlement_conflict.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.amend_expense_with_shares(
  p_expense_id UUID,
  p_title TEXT,
  p_category public.expense_category,
  p_amount BIGINT,
  p_paid_by UUID,
  p_split_method public.split_method_type,
  p_expense_date DATE,
  p_notes TEXT,
  p_amend_reason TEXT,
  p_shares JSONB
)
RETURNS TABLE(new_expense_id UUID, previous_expense_id UUID, version INTEGER)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_max BIGINT := private.max_transaction_amount_idr();
  v_old public.expenses%ROWTYPE;
  v_title TEXT;
  v_reason TEXT;
  v_today DATE;
  v_new_id UUID := pg_catalog.gen_random_uuid();
  v_new_version INTEGER;
  v_now TIMESTAMPTZ := pg_catalog.now();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;

  SELECT e.household_id INTO v_old.household_id
  FROM public.expenses e
  WHERE e.id = p_expense_id;

  IF v_old.household_id IS NULL THEN
    RAISE EXCEPTION 'EXPENSE_NOT_FOUND';
  END IF;

  PERFORM private.acquire_household_ledger_lock(v_old.household_id);

  IF NOT private.is_household_member(v_old.household_id) THEN
    RAISE EXCEPTION 'FORBIDDEN_NOT_MEMBER';
  END IF;

  SELECT * INTO v_old
  FROM public.expenses e
  WHERE e.id = p_expense_id;

  IF v_old.created_by <> v_uid AND NOT private.is_household_admin(v_old.household_id) THEN
    RAISE EXCEPTION 'FORBIDDEN_NOT_OWNER_OR_ADMIN';
  END IF;

  IF v_old.status <> 'active' THEN
    RAISE EXCEPTION 'EXPENSE_NOT_ACTIVE';
  END IF;

  v_reason := pg_catalog.btrim(COALESCE(p_amend_reason, ''));
  IF pg_catalog.char_length(v_reason) < 3 OR pg_catalog.char_length(v_reason) > 500 THEN
    RAISE EXCEPTION 'REASON_REQUIRED';
  END IF;

  v_title := pg_catalog.btrim(COALESCE(p_title, ''));
  IF pg_catalog.char_length(v_title) < 2 OR pg_catalog.char_length(v_title) > 150 THEN
    RAISE EXCEPTION 'INVALID_EXPENSE_TITLE';
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 OR p_amount > v_max THEN
    RAISE EXCEPTION 'AMOUNT_OUT_OF_RANGE';
  END IF;

  v_today := private.today_in_household_tz(v_old.household_id);
  IF p_expense_date IS NULL OR p_expense_date > (v_today + 1) THEN
    RAISE EXCEPTION 'ACCOUNTING_DATE_TOO_FAR_IN_FUTURE';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.household_members hm
    WHERE hm.household_id = v_old.household_id
      AND hm.user_id = p_paid_by
      AND hm.status = 'active'
  ) THEN
    RAISE EXCEPTION 'INVALID_PAID_BY_MEMBER';
  END IF;

  v_new_version := v_old.version + 1;

  -- (1) INSERT versi baru aktif
  INSERT INTO public.expenses (
    id, household_id, title, category, amount, paid_by, split_method,
    expense_date, notes, status, version, root_expense_id, amends_expense_id, created_by
  )
  VALUES (
    v_new_id, v_old.household_id, v_title, p_category, p_amount, p_paid_by, p_split_method,
    p_expense_date, NULLIF(pg_catalog.btrim(COALESCE(p_notes, '')), ''), 'active',
    v_new_version, v_old.root_expense_id, v_old.id, v_uid
  );

  -- (2) INSERT shares baru
  PERFORM private.insert_validated_expense_shares(
    v_new_id, v_old.household_id, p_amount, p_split_method, p_shares
  );

  -- (3) UPDATE versi lama menjadi superseded
  UPDATE public.expenses
  SET status = 'superseded',
      superseded_by_id = v_new_id,
      voided_at = v_now,
      voided_by = v_uid,
      void_reason = v_reason
  WHERE id = v_old.id;

  -- (4) Conditional Blocking pasca-amend
  PERFORM private.assert_no_pending_settlement_conflict(v_old.household_id);

  INSERT INTO public.audit_logs (household_id, actor_id, action, entity_type, entity_id, before_state, after_state, reason)
  VALUES (
    v_old.household_id,
    v_uid,
    'expense.amended',
    'expense',
    v_new_id,
    pg_catalog.jsonb_build_object(
      'expense_id', v_old.id,
      'title', v_old.title,
      'category', v_old.category,
      'amount', v_old.amount::TEXT,
      'paid_by', v_old.paid_by,
      'split_method', v_old.split_method,
      'expense_date', v_old.expense_date,
      'version', v_old.version
    ),
    pg_catalog.jsonb_build_object(
      'expense_id', v_new_id,
      'title', v_title,
      'category', p_category,
      'amount', p_amount::TEXT,
      'paid_by', p_paid_by,
      'split_method', p_split_method,
      'expense_date', p_expense_date,
      'version', v_new_version
    ),
    v_reason
  );

  RETURN QUERY SELECT v_new_id, v_old.id, v_new_version;
END;
$$;

-- ---------------------------------------------------------------------------
-- RPC #9: void_expense
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.void_expense(
  p_expense_id UUID,
  p_reason TEXT
)
RETURNS TABLE(expense_id UUID, status public.expense_status, voided_at TIMESTAMPTZ)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_old public.expenses%ROWTYPE;
  v_reason TEXT;
  v_now TIMESTAMPTZ := pg_catalog.now();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;

  SELECT e.household_id INTO v_old.household_id
  FROM public.expenses e
  WHERE e.id = p_expense_id;

  IF v_old.household_id IS NULL THEN
    RAISE EXCEPTION 'EXPENSE_NOT_FOUND';
  END IF;

  PERFORM private.acquire_household_ledger_lock(v_old.household_id);

  IF NOT private.is_household_member(v_old.household_id) THEN
    RAISE EXCEPTION 'FORBIDDEN_NOT_MEMBER';
  END IF;

  SELECT * INTO v_old
  FROM public.expenses e
  WHERE e.id = p_expense_id;

  IF v_old.created_by <> v_uid AND NOT private.is_household_admin(v_old.household_id) THEN
    RAISE EXCEPTION 'FORBIDDEN_NOT_OWNER_OR_ADMIN';
  END IF;

  IF v_old.status <> 'active' THEN
    RAISE EXCEPTION 'EXPENSE_NOT_ACTIVE';
  END IF;

  v_reason := pg_catalog.btrim(COALESCE(p_reason, ''));
  IF pg_catalog.char_length(v_reason) < 3 OR pg_catalog.char_length(v_reason) > 500 THEN
    RAISE EXCEPTION 'REASON_REQUIRED';
  END IF;

  UPDATE public.expenses
  SET status = 'voided',
      voided_at = v_now,
      voided_by = v_uid,
      void_reason = v_reason
  WHERE id = v_old.id;

  PERFORM private.assert_no_pending_settlement_conflict(v_old.household_id);

  INSERT INTO public.audit_logs (household_id, actor_id, action, entity_type, entity_id, before_state, after_state, reason)
  VALUES (
    v_old.household_id,
    v_uid,
    'expense.voided',
    'expense',
    v_old.id,
    pg_catalog.jsonb_build_object('status', 'active', 'amount', v_old.amount::TEXT),
    pg_catalog.jsonb_build_object('status', 'voided', 'voided_at', v_now),
    v_reason
  );

  RETURN QUERY SELECT v_old.id, 'voided'::public.expense_status, v_now;
END;
$$;

-- ---------------------------------------------------------------------------
-- RPC #10: record_settlement
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.record_settlement(
  p_household_id UUID,
  p_payer_id UUID,
  p_payee_id UUID,
  p_amount BIGINT,
  p_payment_date DATE,
  p_payment_method TEXT,
  p_notes TEXT,
  p_idempotency_key UUID
)
RETURNS TABLE(settlement_id UUID, status public.settlement_status, replayed BOOLEAN)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_max BIGINT := private.max_transaction_amount_idr();
  v_existing public.settlements%ROWTYPE;
  v_today DATE;
  v_payer_bal RECORD;
  v_payee_bal RECORD;
  v_max_settleable BIGINT;
  v_status public.settlement_status;
  v_now TIMESTAMPTZ := pg_catalog.now();
  v_new_id UUID := pg_catalog.gen_random_uuid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;

  IF p_idempotency_key IS NULL THEN
    RAISE EXCEPTION 'IDEMPOTENCY_KEY_REQUIRED';
  END IF;

  PERFORM private.acquire_household_ledger_lock(p_household_id);

  IF NOT private.is_household_member(p_household_id) THEN
    RAISE EXCEPTION 'FORBIDDEN_NOT_MEMBER';
  END IF;

  IF v_uid <> p_payer_id AND v_uid <> p_payee_id THEN
    RAISE EXCEPTION 'FORBIDDEN_ACTOR';
  END IF;

  -- Idempotency replay check
  SELECT * INTO v_existing
  FROM public.settlements s
  WHERE s.idempotency_key = p_idempotency_key;

  IF FOUND THEN
    IF v_existing.household_id = p_household_id
       AND v_existing.created_by = v_uid
       AND v_existing.entry_type = 'payment'
       AND v_existing.payer_id = p_payer_id
       AND v_existing.payee_id = p_payee_id
       AND v_existing.amount = p_amount
       AND v_existing.payment_date = p_payment_date
    THEN
      RETURN QUERY SELECT v_existing.id, v_existing.status, TRUE;
      RETURN;
    ELSE
      RAISE EXCEPTION 'IDEMPOTENCY_KEY_CONFLICT';
    END IF;
  END IF;

  IF p_payer_id = p_payee_id THEN
    RAISE EXCEPTION 'INVALID_SETTLEMENT_PARTIES';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.household_members hm
    WHERE hm.household_id = p_household_id AND hm.user_id = p_payer_id AND hm.status = 'active'
  ) OR NOT EXISTS (
    SELECT 1 FROM public.household_members hm
    WHERE hm.household_id = p_household_id AND hm.user_id = p_payee_id AND hm.status = 'active'
  ) THEN
    RAISE EXCEPTION 'INVALID_SETTLEMENT_PARTIES';
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 OR p_amount > v_max THEN
    RAISE EXCEPTION 'AMOUNT_OUT_OF_RANGE';
  END IF;

  v_today := private.today_in_household_tz(p_household_id);
  IF p_payment_date IS NULL OR p_payment_date > (v_today + 1) THEN
    RAISE EXCEPTION 'ACCOUNTING_DATE_TOO_FAR_IN_FUTURE';
  END IF;

  -- Cegah opposing pending settlement antara pasangan yang sama
  IF EXISTS (
    SELECT 1
    FROM public.settlements s
    WHERE s.household_id = p_household_id
      AND s.status = 'pending'
      AND s.payer_id = p_payee_id
      AND s.payee_id = p_payer_id
  ) THEN
    RAISE EXCEPTION 'PENDING_SETTLEMENT_CONFLICT';
  END IF;

  PERFORM private.assert_no_pending_settlement_conflict(p_household_id);

  SELECT b.confirmed_balance, b.available_debt_to_settle
  INTO v_payer_bal
  FROM public.household_member_balances b
  WHERE b.household_id = p_household_id AND b.user_id = p_payer_id;

  SELECT b.confirmed_balance, b.available_credit_to_receive
  INTO v_payee_bal
  FROM public.household_member_balances b
  WHERE b.household_id = p_household_id AND b.user_id = p_payee_id;

  IF COALESCE(v_payer_bal.confirmed_balance, 0) >= 0
     OR COALESCE(v_payee_bal.confirmed_balance, 0) <= 0
  THEN
    RAISE EXCEPTION 'INSUFFICIENT_SETTLEABLE_BALANCE';
  END IF;

  v_max_settleable := LEAST(
    COALESCE(v_payer_bal.available_debt_to_settle, 0),
    COALESCE(v_payee_bal.available_credit_to_receive, 0)
  );

  IF p_amount > v_max_settleable THEN
    RAISE EXCEPTION 'INSUFFICIENT_SETTLEABLE_BALANCE';
  END IF;

  IF v_uid = p_payee_id THEN
    v_status := 'completed';
    INSERT INTO public.settlements (
      id, household_id, entry_type, payer_id, payee_id, amount, status,
      payment_date, payment_method, notes, idempotency_key,
      created_by, confirmed_by, confirmed_at
    )
    VALUES (
      v_new_id, p_household_id, 'payment', p_payer_id, p_payee_id, p_amount, v_status,
      p_payment_date, NULLIF(pg_catalog.btrim(COALESCE(p_payment_method, '')), ''),
      NULLIF(pg_catalog.btrim(COALESCE(p_notes, '')), ''), p_idempotency_key,
      v_uid, v_uid, v_now
    );
  ELSE
    v_status := 'pending';
    INSERT INTO public.settlements (
      id, household_id, entry_type, payer_id, payee_id, amount, status,
      payment_date, payment_method, notes, idempotency_key, created_by
    )
    VALUES (
      v_new_id, p_household_id, 'payment', p_payer_id, p_payee_id, p_amount, v_status,
      p_payment_date, NULLIF(pg_catalog.btrim(COALESCE(p_payment_method, '')), ''),
      NULLIF(pg_catalog.btrim(COALESCE(p_notes, '')), ''), p_idempotency_key, v_uid
    );
  END IF;

  INSERT INTO public.audit_logs (household_id, actor_id, action, entity_type, entity_id, after_state)
  VALUES (
    p_household_id,
    v_uid,
    'settlement.recorded',
    'settlement',
    v_new_id,
    pg_catalog.jsonb_build_object(
      'payer_id', p_payer_id,
      'payee_id', p_payee_id,
      'amount', p_amount::TEXT,
      'status', v_status,
      'payment_date', p_payment_date
    )
  );

  RETURN QUERY SELECT v_new_id, v_status, FALSE;
END;
$$;

-- ---------------------------------------------------------------------------
-- RPC #11: confirm_settlement
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.confirm_settlement(
  p_settlement_id UUID
)
RETURNS TABLE(settlement_id UUID, status public.settlement_status, confirmed_at TIMESTAMPTZ)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_s public.settlements%ROWTYPE;
  v_payer_confirmed BIGINT;
  v_payee_confirmed BIGINT;
  v_now TIMESTAMPTZ := pg_catalog.now();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;

  SELECT s.household_id INTO v_s.household_id
  FROM public.settlements s
  WHERE s.id = p_settlement_id;

  IF v_s.household_id IS NULL THEN
    RAISE EXCEPTION 'SETTLEMENT_NOT_FOUND';
  END IF;

  PERFORM private.acquire_household_ledger_lock(v_s.household_id);

  IF NOT private.is_household_member(v_s.household_id) THEN
    RAISE EXCEPTION 'FORBIDDEN_NOT_MEMBER';
  END IF;

  SELECT * INTO v_s
  FROM public.settlements s
  WHERE s.id = p_settlement_id;

  IF v_s.payee_id <> v_uid AND NOT private.is_household_admin(v_s.household_id) THEN
    RAISE EXCEPTION 'FORBIDDEN_NOT_PAYEE_OR_ADMIN';
  END IF;

  IF v_s.status <> 'pending' OR v_s.entry_type <> 'payment' THEN
    RAISE EXCEPTION 'SETTLEMENT_NOT_PENDING';
  END IF;

  SELECT COALESCE(b.confirmed_balance, 0) INTO v_payer_confirmed
  FROM public.household_member_balances b
  WHERE b.household_id = v_s.household_id AND b.user_id = v_s.payer_id;

  SELECT COALESCE(b.confirmed_balance, 0) INTO v_payee_confirmed
  FROM public.household_member_balances b
  WHERE b.household_id = v_s.household_id AND b.user_id = v_s.payee_id;

  IF (-v_payer_confirmed) < v_s.amount OR v_payee_confirmed < v_s.amount THEN
    RAISE EXCEPTION 'INSUFFICIENT_SETTLEABLE_BALANCE';
  END IF;

  UPDATE public.settlements
  SET status = 'completed',
      confirmed_by = v_uid,
      confirmed_at = v_now
  WHERE id = v_s.id;

  INSERT INTO public.audit_logs (household_id, actor_id, action, entity_type, entity_id, before_state, after_state)
  VALUES (
    v_s.household_id,
    v_uid,
    'settlement.confirmed',
    'settlement',
    v_s.id,
    pg_catalog.jsonb_build_object('status', 'pending'),
    pg_catalog.jsonb_build_object('status', 'completed', 'confirmed_at', v_now)
  );

  RETURN QUERY SELECT v_s.id, 'completed'::public.settlement_status, v_now;
END;
$$;

-- ---------------------------------------------------------------------------
-- RPC #12: cancel_pending_settlement
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cancel_pending_settlement(
  p_settlement_id UUID,
  p_reason TEXT DEFAULT NULL
)
RETURNS TABLE(settlement_id UUID, status public.settlement_status, cancelled_at TIMESTAMPTZ)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_s public.settlements%ROWTYPE;
  v_reason TEXT := NULLIF(pg_catalog.btrim(COALESCE(p_reason, '')), '');
  v_now TIMESTAMPTZ := pg_catalog.now();
  v_is_admin BOOLEAN;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;

  SELECT s.household_id INTO v_s.household_id
  FROM public.settlements s
  WHERE s.id = p_settlement_id;

  IF v_s.household_id IS NULL THEN
    RAISE EXCEPTION 'SETTLEMENT_NOT_FOUND';
  END IF;

  PERFORM private.acquire_household_ledger_lock(v_s.household_id);

  IF NOT private.is_household_member(v_s.household_id) THEN
    RAISE EXCEPTION 'FORBIDDEN_NOT_MEMBER';
  END IF;

  SELECT * INTO v_s
  FROM public.settlements s
  WHERE s.id = p_settlement_id;

  v_is_admin := private.is_household_admin(v_s.household_id);

  IF v_uid <> v_s.payer_id AND v_uid <> v_s.payee_id AND NOT v_is_admin THEN
    RAISE EXCEPTION 'FORBIDDEN_ACTOR';
  END IF;

  IF v_s.status <> 'pending' OR v_s.entry_type <> 'payment' THEN
    RAISE EXCEPTION 'SETTLEMENT_NOT_PENDING';
  END IF;

  IF v_uid <> v_s.payer_id THEN
    IF v_reason IS NULL OR pg_catalog.char_length(v_reason) < 3 OR pg_catalog.char_length(v_reason) > 500 THEN
      RAISE EXCEPTION 'REASON_REQUIRED';
    END IF;
  ELSIF v_reason IS NOT NULL AND (pg_catalog.char_length(v_reason) < 3 OR pg_catalog.char_length(v_reason) > 500) THEN
    RAISE EXCEPTION 'REASON_REQUIRED';
  END IF;

  UPDATE public.settlements
  SET status = 'cancelled',
      cancelled_by = v_uid,
      cancelled_at = v_now,
      cancel_reason = v_reason
  WHERE id = v_s.id;

  INSERT INTO public.audit_logs (household_id, actor_id, action, entity_type, entity_id, before_state, after_state, reason)
  VALUES (
    v_s.household_id,
    v_uid,
    'settlement.cancelled',
    'settlement',
    v_s.id,
    pg_catalog.jsonb_build_object('status', 'pending'),
    pg_catalog.jsonb_build_object('status', 'cancelled', 'cancelled_at', v_now),
    v_reason
  );

  RETURN QUERY SELECT v_s.id, 'cancelled'::public.settlement_status, v_now;
END;
$$;

-- ---------------------------------------------------------------------------
-- RPC #13: reverse_completed_settlement
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.reverse_completed_settlement(
  p_settlement_id UUID,
  p_reason TEXT,
  p_idempotency_key UUID
)
RETURNS TABLE(original_settlement_id UUID, reversal_settlement_id UUID, reversed_at TIMESTAMPTZ)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_orig public.settlements%ROWTYPE;
  v_existing_rev public.settlements%ROWTYPE;
  v_reason TEXT := pg_catalog.btrim(COALESCE(p_reason, ''));
  v_rev_id UUID := pg_catalog.gen_random_uuid();
  v_now TIMESTAMPTZ := pg_catalog.now();
  v_today DATE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;

  IF p_idempotency_key IS NULL THEN
    RAISE EXCEPTION 'IDEMPOTENCY_KEY_REQUIRED';
  END IF;

  SELECT s.household_id INTO v_orig.household_id
  FROM public.settlements s
  WHERE s.id = p_settlement_id;

  IF v_orig.household_id IS NULL THEN
    RAISE EXCEPTION 'SETTLEMENT_NOT_FOUND';
  END IF;

  PERFORM private.acquire_household_ledger_lock(v_orig.household_id);

  IF NOT private.is_household_member(v_orig.household_id) THEN
    RAISE EXCEPTION 'FORBIDDEN_NOT_MEMBER';
  END IF;

  SELECT * INTO v_orig
  FROM public.settlements s
  WHERE s.id = p_settlement_id;

  IF v_orig.payee_id <> v_uid AND NOT private.is_household_admin(v_orig.household_id) THEN
    RAISE EXCEPTION 'FORBIDDEN_NOT_PAYEE_OR_ADMIN';
  END IF;

  -- Idempotency replay check untuk reversal
  SELECT * INTO v_existing_rev
  FROM public.settlements s
  WHERE s.idempotency_key = p_idempotency_key;

  IF FOUND THEN
    IF v_existing_rev.entry_type = 'reversal'
       AND v_existing_rev.reversal_of_id = p_settlement_id
       AND v_existing_rev.household_id = v_orig.household_id
    THEN
      RETURN QUERY SELECT v_orig.id, v_existing_rev.id, v_orig.reversed_at;
      RETURN;
    ELSE
      RAISE EXCEPTION 'IDEMPOTENCY_KEY_CONFLICT';
    END IF;
  END IF;

  IF v_orig.status <> 'completed' OR v_orig.entry_type <> 'payment' THEN
    RAISE EXCEPTION 'SETTLEMENT_NOT_REVERSIBLE';
  END IF;

  IF v_orig.reversed_at IS NOT NULL THEN
    RAISE EXCEPTION 'SETTLEMENT_ALREADY_REVERSED';
  END IF;

  IF pg_catalog.char_length(v_reason) < 3 OR pg_catalog.char_length(v_reason) > 500 THEN
    RAISE EXCEPTION 'REASON_REQUIRED';
  END IF;

  v_today := private.today_in_household_tz(v_orig.household_id);

  UPDATE public.settlements
  SET reversed_at = v_now,
      reversed_by = v_uid,
      reversal_reason = v_reason
  WHERE id = v_orig.id;

  INSERT INTO public.settlements (
    id, household_id, entry_type, reversal_of_id,
    payer_id, payee_id, amount, status, payment_date,
    payment_method, notes, idempotency_key,
    created_by, confirmed_by, confirmed_at
  )
  VALUES (
    v_rev_id, v_orig.household_id, 'reversal', v_orig.id,
    v_orig.payee_id, v_orig.payer_id, v_orig.amount, 'completed', v_today,
    v_orig.payment_method, 'Reversal: ' || v_reason, p_idempotency_key,
    v_uid, v_uid, v_now
  );

  -- Conditional Blocking pasca-reversal
  PERFORM private.assert_no_pending_settlement_conflict(v_orig.household_id);

  INSERT INTO public.audit_logs (household_id, actor_id, action, entity_type, entity_id, before_state, after_state, reason)
  VALUES (
    v_orig.household_id,
    v_uid,
    'settlement.reversed',
    'settlement',
    v_orig.id,
    pg_catalog.jsonb_build_object('original_settlement_id', v_orig.id, 'amount', v_orig.amount::TEXT, 'payer_id', v_orig.payer_id, 'payee_id', v_orig.payee_id),
    pg_catalog.jsonb_build_object('original_settlement_id', v_orig.id, 'reversal_settlement_id', v_rev_id, 'reversed_at', v_now),
    v_reason
  );

  RETURN QUERY SELECT v_orig.id, v_rev_id, v_now;
END;
$$;

-- ---------------------------------------------------------------------------
-- RPC #14: remind_or_escalate_pending_settlement
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.remind_or_escalate_pending_settlement(
  p_settlement_id UUID,
  p_action TEXT,
  p_note TEXT DEFAULT NULL
)
RETURNS TABLE(settlement_id UUID, action_applied TEXT, action_at TIMESTAMPTZ)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_s public.settlements%ROWTYPE;
  v_action TEXT := pg_catalog.lower(pg_catalog.btrim(COALESCE(p_action, '')));
  v_note TEXT := NULLIF(pg_catalog.btrim(COALESCE(p_note, '')), '');
  v_now TIMESTAMPTZ := pg_catalog.now();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;

  SELECT s.household_id INTO v_s.household_id
  FROM public.settlements s
  WHERE s.id = p_settlement_id;

  IF v_s.household_id IS NULL THEN
    RAISE EXCEPTION 'SETTLEMENT_NOT_FOUND';
  END IF;

  PERFORM private.acquire_household_ledger_lock(v_s.household_id);

  IF NOT private.is_household_member(v_s.household_id) THEN
    RAISE EXCEPTION 'FORBIDDEN_NOT_MEMBER';
  END IF;

  SELECT * INTO v_s
  FROM public.settlements s
  WHERE s.id = p_settlement_id;

  IF v_s.status <> 'pending' OR v_s.entry_type <> 'payment' THEN
    RAISE EXCEPTION 'SETTLEMENT_NOT_PENDING';
  END IF;

  IF v_action = 'remind' THEN
    IF v_uid <> v_s.payer_id THEN
      RAISE EXCEPTION 'FORBIDDEN_ACTOR';
    END IF;
    IF v_s.last_reminded_at IS NOT NULL AND v_s.last_reminded_at > (v_now - INTERVAL '24 hours') THEN
      RAISE EXCEPTION 'REMIND_RATE_LIMITED';
    END IF;

    UPDATE public.settlements
    SET last_reminded_at = v_now
    WHERE id = v_s.id;

    INSERT INTO public.audit_logs (household_id, actor_id, action, entity_type, entity_id, after_state)
    VALUES (
      v_s.household_id,
      v_uid,
      'settlement.reminded',
      'settlement',
      v_s.id,
      pg_catalog.jsonb_build_object('last_reminded_at', v_now)
    );

  ELSIF v_action = 'escalate' THEN
    IF v_uid <> v_s.payer_id AND v_uid <> v_s.payee_id THEN
      RAISE EXCEPTION 'FORBIDDEN_ACTOR';
    END IF;
    IF v_note IS NULL OR pg_catalog.char_length(v_note) < 3 OR pg_catalog.char_length(v_note) > 500 THEN
      RAISE EXCEPTION 'REASON_REQUIRED';
    END IF;

    UPDATE public.settlements
    SET escalated_at = v_now,
        escalated_by = v_uid,
        escalation_note = v_note
    WHERE id = v_s.id;

    INSERT INTO public.audit_logs (household_id, actor_id, action, entity_type, entity_id, after_state, reason)
    VALUES (
      v_s.household_id,
      v_uid,
      'settlement.escalated',
      'settlement',
      v_s.id,
      pg_catalog.jsonb_build_object('escalated_at', v_now, 'escalated_by', v_uid),
      v_note
    );

  ELSE
    RAISE EXCEPTION 'INVALID_ACTION';
  END IF;

  RETURN QUERY SELECT v_s.id, v_action, v_now;
END;
$$;

-- Least-privilege EXECUTE grants untuk RPC #7-#14
REVOKE ALL ON FUNCTION public.create_expense_with_shares(uuid, text, public.expense_category, bigint, uuid, public.split_method_type, date, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.amend_expense_with_shares(uuid, text, public.expense_category, bigint, uuid, public.split_method_type, date, text, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.void_expense(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.record_settlement(uuid, uuid, uuid, bigint, date, text, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.confirm_settlement(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.cancel_pending_settlement(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.reverse_completed_settlement(uuid, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.remind_or_escalate_pending_settlement(uuid, text, text) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.create_expense_with_shares(uuid, text, public.expense_category, bigint, uuid, public.split_method_type, date, text, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.amend_expense_with_shares(uuid, text, public.expense_category, bigint, uuid, public.split_method_type, date, text, text, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.void_expense(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.record_settlement(uuid, uuid, uuid, bigint, date, text, text, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_settlement(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_pending_settlement(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.reverse_completed_settlement(uuid, text, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.remind_or_escalate_pending_settlement(uuid, text, text) TO authenticated;
