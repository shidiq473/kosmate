-- Migration: 00005_views_and_household_rpcs.sql
-- KosMate v1.2 — View household_member_balances (security_invoker), guard pending conflict, dan RPC #1-#6.

CREATE OR REPLACE VIEW public.household_member_balances
WITH (security_invoker = true) AS
WITH members AS (
  SELECT household_id, user_id, role, status
  FROM public.household_members
),
paid_active AS (
  SELECT household_id, paid_by AS user_id, SUM(amount)::BIGINT AS total_paid
  FROM public.expenses
  WHERE status = 'active'
  GROUP BY household_id, paid_by
),
share_active AS (
  SELECT es.household_id, es.user_id, SUM(es.share_amount)::BIGINT AS total_share
  FROM public.expense_shares es
  JOIN public.expenses e
    ON e.id = es.expense_id AND e.household_id = es.household_id
  WHERE e.status = 'active'
  GROUP BY es.household_id, es.user_id
),
completed_out AS (
  SELECT household_id, payer_id AS user_id, SUM(amount)::BIGINT AS total_completed_out
  FROM public.settlements
  WHERE status = 'completed'
  GROUP BY household_id, payer_id
),
completed_in AS (
  SELECT household_id, payee_id AS user_id, SUM(amount)::BIGINT AS total_completed_in
  FROM public.settlements
  WHERE status = 'completed'
  GROUP BY household_id, payee_id
),
pending_out AS (
  SELECT household_id, payer_id AS user_id, SUM(amount)::BIGINT AS total_pending_out
  FROM public.settlements
  WHERE status = 'pending'
  GROUP BY household_id, payer_id
),
pending_in AS (
  SELECT household_id, payee_id AS user_id, SUM(amount)::BIGINT AS total_pending_in
  FROM public.settlements
  WHERE status = 'pending'
  GROUP BY household_id, payee_id
),
computed AS (
  SELECT
    m.household_id,
    m.user_id,
    m.role,
    m.status,
    COALESCE(pa.total_paid, 0::BIGINT) AS total_paid,
    COALESCE(sa.total_share, 0::BIGINT) AS total_share,
    COALESCE(co.total_completed_out, 0::BIGINT) AS total_completed_out,
    COALESCE(ci.total_completed_in, 0::BIGINT) AS total_completed_in,
    COALESCE(po.total_pending_out, 0::BIGINT) AS pending_out,
    COALESCE(pi.total_pending_in, 0::BIGINT) AS pending_in,
    (
      (COALESCE(pa.total_paid, 0::BIGINT) - COALESCE(sa.total_share, 0::BIGINT))
      + (COALESCE(co.total_completed_out, 0::BIGINT) - COALESCE(ci.total_completed_in, 0::BIGINT))
    )::BIGINT AS confirmed_balance
  FROM members m
  LEFT JOIN paid_active pa ON pa.household_id = m.household_id AND pa.user_id = m.user_id
  LEFT JOIN share_active sa ON sa.household_id = m.household_id AND sa.user_id = m.user_id
  LEFT JOIN completed_out co ON co.household_id = m.household_id AND co.user_id = m.user_id
  LEFT JOIN completed_in ci ON ci.household_id = m.household_id AND ci.user_id = m.user_id
  LEFT JOIN pending_out po ON po.household_id = m.household_id AND po.user_id = m.user_id
  LEFT JOIN pending_in pi ON pi.household_id = m.household_id AND pi.user_id = m.user_id
)
SELECT
  household_id,
  user_id,
  role,
  status,
  total_paid,
  total_share,
  total_completed_out,
  total_completed_in,
  confirmed_balance,
  pending_out,
  pending_in,
  (confirmed_balance + pending_out - pending_in)::BIGINT AS projected_balance,
  GREATEST(0::BIGINT, (-confirmed_balance) - pending_out) AS available_debt_to_settle,
  GREATEST(0::BIGINT, confirmed_balance - pending_in) AS available_credit_to_receive
FROM computed;

REVOKE ALL ON public.household_member_balances FROM PUBLIC, anon;
GRANT SELECT ON public.household_member_balances TO authenticated;

-- Helper internal validasi konflik reservasi pending settlement (dipanggil di bawah lock)
CREATE OR REPLACE FUNCTION private.assert_no_pending_settlement_conflict(p_household_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.household_member_balances b
    WHERE b.household_id = p_household_id
      AND (
        b.pending_out > GREATEST(0::BIGINT, -b.confirmed_balance)
        OR b.pending_in > GREATEST(0::BIGINT, b.confirmed_balance)
      )
  ) THEN
    RAISE EXCEPTION 'PENDING_SETTLEMENT_CONFLICT';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION private.assert_no_pending_settlement_conflict(uuid) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- RPC #1: create_household_with_admin
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_household_with_admin(
  p_name TEXT,
  p_description TEXT DEFAULT NULL,
  p_address TEXT DEFAULT NULL,
  p_timezone TEXT DEFAULT 'Asia/Jakarta'
)
RETURNS TABLE(household_id UUID)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_name TEXT;
  v_tz TEXT;
  v_hh_id UUID;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;

  v_name := pg_catalog.btrim(COALESCE(p_name, ''));
  IF pg_catalog.char_length(v_name) < 2 OR pg_catalog.char_length(v_name) > 100 THEN
    RAISE EXCEPTION 'INVALID_HOUSEHOLD_NAME';
  END IF;

  v_tz := pg_catalog.btrim(COALESCE(p_timezone, 'Asia/Jakarta'));
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_timezone_names tn WHERE tn.name = v_tz
  ) THEN
    RAISE EXCEPTION 'INVALID_TIMEZONE';
  END IF;

  INSERT INTO public.households (name, description, address, timezone, created_by)
  VALUES (
    v_name,
    NULLIF(pg_catalog.btrim(COALESCE(p_description, '')), ''),
    NULLIF(pg_catalog.btrim(COALESCE(p_address, '')), ''),
    v_tz,
    v_uid
  )
  RETURNING id INTO v_hh_id;

  INSERT INTO public.household_members (household_id, user_id, role, status)
  VALUES (v_hh_id, v_uid, 'admin', 'active');

  INSERT INTO public.profile_sensitive_details (user_id, active_household_id)
  VALUES (v_uid, v_hh_id)
  ON CONFLICT (user_id) DO UPDATE
    SET active_household_id = COALESCE(public.profile_sensitive_details.active_household_id, EXCLUDED.active_household_id);

  INSERT INTO public.audit_logs (household_id, actor_id, action, entity_type, entity_id, after_state)
  VALUES (
    v_hh_id,
    v_uid,
    'household.created',
    'household',
    v_hh_id,
    pg_catalog.jsonb_build_object('name', v_name, 'timezone', v_tz)
  );

  RETURN QUERY SELECT v_hh_id;
END;
$$;

-- ---------------------------------------------------------------------------
-- RPC #2: accept_household_invitation
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.accept_household_invitation(
  p_token_hash TEXT DEFAULT NULL,
  p_code_hash TEXT DEFAULT NULL
)
RETURNS TABLE(household_id UUID, role public.household_role)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_token_hash TEXT := NULLIF(pg_catalog.lower(pg_catalog.btrim(COALESCE(p_token_hash, ''))), '');
  v_code_hash TEXT := NULLIF(pg_catalog.lower(pg_catalog.btrim(COALESCE(p_code_hash, ''))), '');
  v_inv public.household_invitations%ROWTYPE;
  v_user_email TEXT;
  v_existing public.household_members%ROWTYPE;
  v_new_use_count INTEGER;
  v_new_status public.invitation_status;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;

  IF (v_token_hash IS NULL AND v_code_hash IS NULL) OR (v_token_hash IS NOT NULL AND v_code_hash IS NOT NULL) THEN
    RAISE EXCEPTION 'INVALID_INVITATION_HASH';
  END IF;

  IF v_token_hash IS NOT NULL AND v_token_hash !~ '^[a-f0-9]{64}$' THEN
    RAISE EXCEPTION 'INVALID_INVITATION_HASH';
  END IF;
  IF v_code_hash IS NOT NULL AND v_code_hash !~ '^[a-f0-9]{64}$' THEN
    RAISE EXCEPTION 'INVALID_INVITATION_HASH';
  END IF;

  IF v_token_hash IS NOT NULL THEN
    SELECT * INTO v_inv
    FROM public.household_invitations i
    WHERE i.token_hash = v_token_hash
    FOR UPDATE;
  ELSE
    SELECT * INTO v_inv
    FROM public.household_invitations i
    WHERE i.code_hash = v_code_hash
    FOR UPDATE;
  END IF;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'INVITATION_NOT_FOUND';
  END IF;

  IF v_inv.status <> 'pending' THEN
    RAISE EXCEPTION 'INVITATION_NOT_ACTIVE';
  END IF;

  IF v_inv.expires_at <= pg_catalog.now() THEN
    UPDATE public.household_invitations
    SET status = 'expired'
    WHERE id = v_inv.id;
    RAISE EXCEPTION 'INVITATION_EXPIRED';
  END IF;

  IF v_inv.use_count >= v_inv.max_uses THEN
    RAISE EXCEPTION 'INVITATION_MAX_USES_REACHED';
  END IF;

  IF v_inv.invited_email IS NOT NULL THEN
    SELECT pg_catalog.lower(pg_catalog.btrim(u.email))
    INTO v_user_email
    FROM auth.users u
    WHERE u.id = v_uid;

    IF v_user_email IS NULL OR v_user_email <> pg_catalog.lower(pg_catalog.btrim(v_inv.invited_email)) THEN
      RAISE EXCEPTION 'FORBIDDEN_EMAIL_MISMATCH';
    END IF;
  END IF;

  PERFORM private.acquire_household_ledger_lock(v_inv.household_id);

  SELECT * INTO v_existing
  FROM public.household_members hm
  WHERE hm.household_id = v_inv.household_id
    AND hm.user_id = v_uid;

  IF FOUND THEN
    IF v_existing.status = 'active' THEN
      RAISE EXCEPTION 'ALREADY_HOUSEHOLD_MEMBER';
    END IF;
    UPDATE public.household_members
    SET status = 'active',
        role = v_inv.role,
        joined_at = pg_catalog.now(),
        left_at = NULL
    WHERE id = v_existing.id;
  ELSE
    INSERT INTO public.household_members (household_id, user_id, role, status)
    VALUES (v_inv.household_id, v_uid, v_inv.role, 'active');
  END IF;

  v_new_use_count := v_inv.use_count + 1;
  v_new_status := CASE WHEN v_new_use_count >= v_inv.max_uses THEN 'accepted'::public.invitation_status ELSE 'pending'::public.invitation_status END;

  UPDATE public.household_invitations
  SET use_count = v_new_use_count,
      status = v_new_status,
      accepted_by = v_uid,
      accepted_at = pg_catalog.now()
  WHERE id = v_inv.id;

  INSERT INTO public.profile_sensitive_details (user_id, active_household_id)
  VALUES (v_uid, v_inv.household_id)
  ON CONFLICT (user_id) DO UPDATE
    SET active_household_id = COALESCE(public.profile_sensitive_details.active_household_id, EXCLUDED.active_household_id);

  INSERT INTO public.audit_logs (household_id, actor_id, action, entity_type, entity_id, after_state)
  VALUES (
    v_inv.household_id,
    v_uid,
    'invitation.accepted',
    'invitation',
    v_inv.id,
    pg_catalog.jsonb_build_object(
      'code_hint', v_inv.code_hint,
      'role', v_inv.role,
      'use_count', v_new_use_count,
      'status', v_new_status
    )
  );

  RETURN QUERY SELECT v_inv.household_id, v_inv.role;
END;
$$;

-- ---------------------------------------------------------------------------
-- RPC #3: update_household_member_role
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.update_household_member_role(
  p_household_id UUID,
  p_target_user_id UUID,
  p_new_role public.household_role
)
RETURNS TABLE(user_id UUID, role public.household_role)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_target public.household_members%ROWTYPE;
  v_admin_count INTEGER;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;

  PERFORM private.acquire_household_ledger_lock(p_household_id);

  IF NOT private.is_household_member(p_household_id) THEN
    RAISE EXCEPTION 'FORBIDDEN_NOT_MEMBER';
  END IF;

  IF NOT private.is_household_admin(p_household_id) THEN
    RAISE EXCEPTION 'FORBIDDEN_NOT_ADMIN';
  END IF;

  SELECT * INTO v_target
  FROM public.household_members hm
  WHERE hm.household_id = p_household_id
    AND hm.user_id = p_target_user_id;

  IF NOT FOUND OR v_target.status <> 'active' THEN
    RAISE EXCEPTION 'MEMBER_NOT_ACTIVE';
  END IF;

  IF v_target.role = 'admin' AND p_new_role = 'member' THEN
    SELECT COUNT(*)::INTEGER INTO v_admin_count
    FROM public.household_members hm
    WHERE hm.household_id = p_household_id
      AND hm.status = 'active'
      AND hm.role = 'admin';

    IF v_admin_count <= 1 THEN
      RAISE EXCEPTION 'LAST_ADMIN_CANNOT_LEAVE_OR_DEMOTE';
    END IF;
  END IF;

  IF v_target.role <> p_new_role THEN
    UPDATE public.household_members
    SET role = p_new_role
    WHERE id = v_target.id;

    INSERT INTO public.audit_logs (household_id, actor_id, action, entity_type, entity_id, before_state, after_state)
    VALUES (
      p_household_id,
      v_uid,
      'member.role_changed',
      'household_member',
      v_target.id,
      pg_catalog.jsonb_build_object('user_id', p_target_user_id, 'role', v_target.role),
      pg_catalog.jsonb_build_object('user_id', p_target_user_id, 'role', p_new_role)
    );
  END IF;

  RETURN QUERY SELECT p_target_user_id, p_new_role;
END;
$$;

-- ---------------------------------------------------------------------------
-- RPC #4: deactivate_or_leave_member
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.deactivate_or_leave_member(
  p_household_id UUID,
  p_target_user_id UUID
)
RETURNS TABLE(user_id UUID, status public.member_status, left_at TIMESTAMPTZ)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_target public.household_members%ROWTYPE;
  v_bal RECORD;
  v_admin_count INTEGER;
  v_left_at TIMESTAMPTZ := pg_catalog.now();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;

  PERFORM private.acquire_household_ledger_lock(p_household_id);

  IF NOT private.is_household_member(p_household_id) THEN
    RAISE EXCEPTION 'FORBIDDEN_NOT_MEMBER';
  END IF;

  IF v_uid <> p_target_user_id AND NOT private.is_household_admin(p_household_id) THEN
    RAISE EXCEPTION 'FORBIDDEN_NOT_SELF_OR_ADMIN';
  END IF;

  SELECT * INTO v_target
  FROM public.household_members hm
  WHERE hm.household_id = p_household_id
    AND hm.user_id = p_target_user_id;

  IF NOT FOUND OR v_target.status <> 'active' THEN
    RAISE EXCEPTION 'MEMBER_NOT_ACTIVE';
  END IF;

  SELECT b.confirmed_balance, b.pending_out, b.pending_in
  INTO v_bal
  FROM public.household_member_balances b
  WHERE b.household_id = p_household_id
    AND b.user_id = p_target_user_id;

  IF COALESCE(v_bal.confirmed_balance, 0) <> 0
     OR COALESCE(v_bal.pending_out, 0) <> 0
     OR COALESCE(v_bal.pending_in, 0) <> 0
  THEN
    RAISE EXCEPTION 'NON_ZERO_BALANCE_OR_PENDING';
  END IF;

  IF v_target.role = 'admin' THEN
    SELECT COUNT(*)::INTEGER INTO v_admin_count
    FROM public.household_members hm
    WHERE hm.household_id = p_household_id
      AND hm.status = 'active'
      AND hm.role = 'admin';

    IF v_admin_count <= 1 THEN
      RAISE EXCEPTION 'LAST_ADMIN_CANNOT_LEAVE_OR_DEMOTE';
    END IF;
  END IF;

  UPDATE public.household_members
  SET status = 'inactive',
      left_at = v_left_at
  WHERE id = v_target.id;

  UPDATE public.profile_sensitive_details AS psd
  SET active_household_id = NULL
  WHERE psd.user_id = p_target_user_id
    AND psd.active_household_id = p_household_id;

  INSERT INTO public.audit_logs (household_id, actor_id, action, entity_type, entity_id, before_state, after_state)
  VALUES (
    p_household_id,
    v_uid,
    'member.deactivated',
    'household_member',
    v_target.id,
    pg_catalog.jsonb_build_object('user_id', p_target_user_id, 'status', 'active', 'role', v_target.role),
    pg_catalog.jsonb_build_object('user_id', p_target_user_id, 'status', 'inactive', 'left_at', v_left_at)
  );

  RETURN QUERY SELECT p_target_user_id, 'inactive'::public.member_status, v_left_at;
END;
$$;

-- ---------------------------------------------------------------------------
-- RPC #5: get_household_member_directory (masking privasi phone & payment_info)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_household_member_directory(
  p_household_id UUID
)
RETURNS TABLE(
  user_id UUID,
  full_name TEXT,
  role public.household_role,
  status public.member_status,
  joined_at TIMESTAMPTZ,
  phone TEXT,
  payment_info TEXT
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_caller_balance BIGINT := 0;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;

  IF NOT private.is_household_member(p_household_id) THEN
    RAISE EXCEPTION 'FORBIDDEN_NOT_MEMBER';
  END IF;

  SELECT COALESCE(b.confirmed_balance, 0::BIGINT)
  INTO v_caller_balance
  FROM public.household_member_balances b
  WHERE b.household_id = p_household_id
    AND b.user_id = v_uid;

  RETURN QUERY
  SELECT
    hm.user_id,
    p.full_name,
    hm.role,
    hm.status,
    hm.joined_at,
    CASE
      WHEN hm.user_id = v_uid THEN psd.phone
      WHEN hm.status = 'active' AND psd.phone_visibility = 'household_active' THEN psd.phone
      ELSE NULL
    END AS phone,
    CASE
      WHEN hm.user_id = v_uid THEN psd.payment_info
      WHEN hm.status <> 'active' THEN NULL
      WHEN psd.payment_info_visibility = 'household_active' THEN psd.payment_info
      WHEN psd.payment_info_visibility = 'counterparties_only' AND (
        (v_caller_balance < 0 AND COALESCE(tb.confirmed_balance, 0) > 0)
        OR (v_caller_balance > 0 AND COALESCE(tb.confirmed_balance, 0) < 0)
        OR EXISTS (
          SELECT 1
          FROM public.settlements s
          WHERE s.household_id = p_household_id
            AND s.status = 'pending'
            AND (
              (s.payer_id = v_uid AND s.payee_id = hm.user_id)
              OR (s.payer_id = hm.user_id AND s.payee_id = v_uid)
            )
        )
      ) THEN psd.payment_info
      ELSE NULL
    END AS payment_info
  FROM public.household_members hm
  JOIN public.profiles p ON p.id = hm.user_id
  LEFT JOIN public.profile_sensitive_details psd ON psd.user_id = hm.user_id
  LEFT JOIN public.household_member_balances tb
    ON tb.household_id = hm.household_id AND tb.user_id = hm.user_id
  WHERE hm.household_id = p_household_id
  ORDER BY (hm.status = 'active') DESC, hm.role ASC, p.full_name ASC;
END;
$$;

-- ---------------------------------------------------------------------------
-- RPC #6: complete_chore_and_schedule_next
-- SECURITY DEFINER agar member non-admin yang ditugaskan dapat menjadwalkan siklus
-- berikutnya tanpa membuka INSERT langsung ke public.chore_assignments bagi non-admin.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.complete_chore_and_schedule_next(
  p_assignment_id UUID,
  p_notes TEXT DEFAULT NULL
)
RETURNS TABLE(completed_assignment_id UUID, next_assignment_id UUID)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_assign public.chore_assignments%ROWTYPE;
  v_chore public.chores%ROWTYPE;
  v_now TIMESTAMPTZ := pg_catalog.now();
  v_next_date DATE;
  v_next_due_at TIMESTAMPTZ;
  v_next_id UUID := NULL;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;

  SELECT * INTO v_assign
  FROM public.chore_assignments ca
  WHERE ca.id = p_assignment_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'CHORE_ASSIGNMENT_NOT_FOUND';
  END IF;

  IF NOT private.is_household_member(v_assign.household_id) THEN
    RAISE EXCEPTION 'FORBIDDEN_NOT_MEMBER';
  END IF;

  IF v_assign.assigned_to <> v_uid AND NOT private.is_household_admin(v_assign.household_id) THEN
    RAISE EXCEPTION 'FORBIDDEN_NOT_ASSIGNEE_OR_ADMIN';
  END IF;

  IF v_assign.status <> 'pending' THEN
    RAISE EXCEPTION 'CHORE_ALREADY_COMPLETED';
  END IF;

  SELECT * INTO v_chore
  FROM public.chores c
  WHERE c.id = v_assign.chore_id
    AND c.household_id = v_assign.household_id;

  UPDATE public.chore_assignments
  SET status = 'completed',
      completed_at = v_now,
      completed_by = v_uid,
      notes = COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_notes, '')), ''), notes)
  WHERE id = v_assign.id;

  IF v_chore.is_active AND v_chore.frequency IN ('daily', 'weekly', 'monthly') THEN
    IF v_chore.frequency = 'daily' THEN
      v_next_date := v_assign.scheduled_date + 1;
      v_next_due_at := v_assign.due_at + INTERVAL '1 day';
    ELSIF v_chore.frequency = 'weekly' THEN
      v_next_date := v_assign.scheduled_date + 7;
      v_next_due_at := v_assign.due_at + INTERVAL '7 days';
    ELSE
      v_next_date := (v_assign.scheduled_date + INTERVAL '1 month')::DATE;
      v_next_due_at := v_assign.due_at + INTERVAL '1 month';
    END IF;

    INSERT INTO public.chore_assignments (household_id, chore_id, assigned_to, scheduled_date, due_at, status)
    VALUES (v_assign.household_id, v_assign.chore_id, v_assign.assigned_to, v_next_date, v_next_due_at, 'pending')
    ON CONFLICT (chore_id, scheduled_date) DO NOTHING
    RETURNING id INTO v_next_id;
  END IF;

  RETURN QUERY SELECT v_assign.id, v_next_id;
END;
$$;

-- Least-privilege EXECUTE grants untuk RPC #1-#6
REVOKE ALL ON FUNCTION public.create_household_with_admin(text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.accept_household_invitation(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.update_household_member_role(uuid, uuid, public.household_role) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.deactivate_or_leave_member(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_household_member_directory(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.complete_chore_and_schedule_next(uuid, text) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.create_household_with_admin(text, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.accept_household_invitation(text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_household_member_role(uuid, uuid, public.household_role) TO authenticated;
GRANT EXECUTE ON FUNCTION public.deactivate_or_leave_member(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_household_member_directory(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.complete_chore_and_schedule_next(uuid, text) TO authenticated;
