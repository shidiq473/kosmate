-- Migration: 00007_phase1_audit_hardening.sql
-- KosMate v1.2 (Phase 1.1) — Penyelesaian seluruh temuan Phase 1 Technical Audit:
--   HIGH-01 : Cabut UPDATE langsung chore_assignments + trigger proteksi kolom/status
--   HIGH-02 : Recalculate & validasi integer/BIGINT equal & percentage (Hamilton) di DB
--   HIGH-03 : Konvergensi kanonis fungsi yang sempat di-hot-patch ke schema_migrations
--   MEDIUM-01: Hardening schema public USAGE, default privileges, dan relacl view saldo
--   MEDIUM-02: Validasi IANA timezone & kunci created_by/id/created_at pada households
--   MEDIUM-03: Kunci transisi status & kolom hash/counter pada household_invitations
--   LOW-01  : Hapus UPDATE mati sebelum RAISE EXCEPTION INVITATION_EXPIRED
--   LOW-02  : Cek membership sebelum FOR UPDATE & skip jadwal ulang bila assignee inactive
--   LOW-03  : Tambah created_by = v_uid pada replay check reverse_completed_settlement
--
-- CATATAN: Migrasi ini bersifat maju (non-destructive) dan tidak mengubah/menghapus 00001-00006.

-- ===========================================================================
-- 1. MEDIUM-01 — Schema USAGE, Default Privileges & View ACL Least-Privilege
-- ===========================================================================

REVOKE ALL ON SCHEMA public FROM PUBLIC, anon;
GRANT USAGE ON SCHEMA public TO postgres, authenticator, authenticated, service_role, supabase_auth_admin;

ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM PUBLIC, anon, authenticated;

ALTER DEFAULT PRIVILEGES IN SCHEMA private REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA private REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA private REVOKE ALL ON FUNCTIONS FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  EXECUTE 'ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated';
  EXECUTE 'ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated';
  EXECUTE 'ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM PUBLIC, anon, authenticated';
EXCEPTION WHEN insufficient_privilege THEN
  NULL;
END $$;

REVOKE ALL ON public.household_member_balances FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.household_member_balances TO authenticated;

-- ===========================================================================
-- 2. HIGH-01 & LOW-02 — Proteksi chore_assignments & RPC #6 Hardening
-- ===========================================================================

REVOKE UPDATE ON public.chore_assignments FROM PUBLIC, anon, authenticated;
DROP POLICY IF EXISTS "chore_assign_update_assignee_or_admin" ON public.chore_assignments;

CREATE OR REPLACE FUNCTION private.trg_guard_chores_and_assignments()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  IF TG_TABLE_NAME = 'chores' AND TG_OP = 'UPDATE' THEN
    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.household_id IS DISTINCT FROM OLD.household_id
       OR NEW.created_by IS DISTINCT FROM OLD.created_by
       OR NEW.created_at IS DISTINCT FROM OLD.created_at
    THEN
      RAISE EXCEPTION 'IMMUTABLE_CHORE_IDENTITY';
    END IF;
    RETURN NEW;
  END IF;

  IF TG_TABLE_NAME = 'chore_assignments' THEN
    IF TG_OP = 'INSERT' THEN
      IF NEW.status <> 'pending'
         OR NEW.completed_at IS NOT NULL
         OR NEW.completed_by IS NOT NULL
      THEN
        RAISE EXCEPTION 'INVALID_INITIAL_CHORE_STATE';
      END IF;

      IF NOT EXISTS (
        SELECT 1
        FROM public.household_members hm
        WHERE hm.household_id = NEW.household_id
          AND hm.user_id = NEW.assigned_to
          AND hm.status = 'active'
      ) THEN
        RAISE EXCEPTION 'ASSIGNEE_NOT_ACTIVE_MEMBER';
      END IF;

      RETURN NEW;
    END IF;

    IF TG_OP = 'UPDATE' THEN
      IF NEW.id IS DISTINCT FROM OLD.id
         OR NEW.household_id IS DISTINCT FROM OLD.household_id
         OR NEW.chore_id IS DISTINCT FROM OLD.chore_id
         OR NEW.assigned_to IS DISTINCT FROM OLD.assigned_to
         OR NEW.scheduled_date IS DISTINCT FROM OLD.scheduled_date
         OR NEW.due_at IS DISTINCT FROM OLD.due_at
         OR NEW.created_at IS DISTINCT FROM OLD.created_at
      THEN
        RAISE EXCEPTION 'IMMUTABLE_CHORE_ASSIGNMENT_FIELDS';
      END IF;

      IF OLD.status = 'completed' THEN
        RAISE EXCEPTION 'CHORE_ALREADY_COMPLETED';
      END IF;

      RETURN NEW;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.trg_guard_chores_and_assignments() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_chores_guard ON public.chores;
CREATE TRIGGER trg_chores_guard
  BEFORE UPDATE ON public.chores
  FOR EACH ROW EXECUTE FUNCTION private.trg_guard_chores_and_assignments();

DROP TRIGGER IF EXISTS trg_chore_assignments_guard ON public.chore_assignments;
CREATE TRIGGER trg_chore_assignments_guard
  BEFORE INSERT OR UPDATE ON public.chore_assignments
  FOR EACH ROW EXECUTE FUNCTION private.trg_guard_chores_and_assignments();

-- RPC #6: cek membership SEBELUM FOR UPDATE & skip siklus baru bila assignee sudah inactive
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
  v_household_id UUID;
  v_assign public.chore_assignments%ROWTYPE;
  v_chore public.chores%ROWTYPE;
  v_now TIMESTAMPTZ := pg_catalog.now();
  v_next_date DATE;
  v_next_due_at TIMESTAMPTZ;
  v_next_id UUID := NULL;
  v_assignee_active BOOLEAN := FALSE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;

  SELECT ca.household_id INTO v_household_id
  FROM public.chore_assignments ca
  WHERE ca.id = p_assignment_id;

  IF v_household_id IS NULL THEN
    RAISE EXCEPTION 'CHORE_ASSIGNMENT_NOT_FOUND';
  END IF;

  IF NOT private.is_household_member(v_household_id) THEN
    RAISE EXCEPTION 'FORBIDDEN_NOT_MEMBER';
  END IF;

  SELECT * INTO v_assign
  FROM public.chore_assignments ca
  WHERE ca.id = p_assignment_id
    AND ca.household_id = v_household_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'CHORE_ASSIGNMENT_NOT_FOUND';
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

  UPDATE public.chore_assignments AS ca
  SET status = 'completed',
      completed_at = v_now,
      completed_by = v_uid,
      notes = COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_notes, '')), ''), ca.notes)
  WHERE ca.id = v_assign.id;

  SELECT EXISTS (
    SELECT 1
    FROM public.household_members hm
    WHERE hm.household_id = v_assign.household_id
      AND hm.user_id = v_assign.assigned_to
      AND hm.status = 'active'
  ) INTO v_assignee_active;

  IF v_chore.is_active AND v_assignee_active AND v_chore.frequency IN ('daily', 'weekly', 'monthly') THEN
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

REVOKE ALL ON FUNCTION public.complete_chore_and_schedule_next(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_chore_and_schedule_next(uuid, text) TO authenticated;

-- ===========================================================================
-- 3. MEDIUM-02 — Validasi IANA Timezone & Immutable Identity pada households
-- ===========================================================================

CREATE OR REPLACE FUNCTION private.trg_guard_households()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  NEW.timezone := pg_catalog.btrim(COALESCE(NEW.timezone, ''));

  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_timezone_names tn
    WHERE tn.name = NEW.timezone
  ) THEN
    RAISE EXCEPTION 'INVALID_TIMEZONE';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.created_by IS DISTINCT FROM OLD.created_by
       OR NEW.created_at IS DISTINCT FROM OLD.created_at
    THEN
      RAISE EXCEPTION 'IMMUTABLE_HOUSEHOLD_IDENTITY';
    END IF;

    IF NEW.timezone IS DISTINCT FROM OLD.timezone THEN
      PERFORM pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtextextended(NEW.id::TEXT, 202601)
      );
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.trg_guard_households() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_households_guard ON public.households;
CREATE TRIGGER trg_households_guard
  BEFORE INSERT OR UPDATE ON public.households
  FOR EACH ROW EXECUTE FUNCTION private.trg_guard_households();

-- ===========================================================================
-- 4. MEDIUM-03 & LOW-01 — Transisi Status & Integritas Hash Undangan
-- ===========================================================================

DROP POLICY IF EXISTS "inv_update_admin" ON public.household_invitations;
CREATE POLICY "inv_update_admin" ON public.household_invitations
  FOR UPDATE TO authenticated
  USING (
    (SELECT private.is_household_admin(household_id))
    AND status = 'pending'
  )
  WITH CHECK (
    (SELECT private.is_household_admin(household_id))
    AND status = 'revoked'
  );

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_constraint c
    JOIN pg_catalog.pg_class t ON t.oid = c.conrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND t.relname = 'household_invitations'
      AND c.conname = 'household_invitations_revoked_audit_check'
  ) THEN
    ALTER TABLE public.household_invitations
      ADD CONSTRAINT household_invitations_revoked_audit_check CHECK (
        status <> 'revoked' OR (revoked_at IS NOT NULL AND revoked_by IS NOT NULL)
      );
  END IF;
END $$;

CREATE OR REPLACE FUNCTION private.trg_guard_household_invitations()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_uid UUID := (SELECT auth.uid());
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'pending'
       OR NEW.use_count <> 0
       OR NEW.accepted_by IS NOT NULL
       OR NEW.accepted_at IS NOT NULL
       OR NEW.revoked_by IS NOT NULL
       OR NEW.revoked_at IS NOT NULL
       OR NEW.expires_at <= pg_catalog.now()
    THEN
      RAISE EXCEPTION 'INVALID_INITIAL_INVITATION_STATE';
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.household_id IS DISTINCT FROM OLD.household_id
       OR NEW.code_hash IS DISTINCT FROM OLD.code_hash
       OR NEW.code_hint IS DISTINCT FROM OLD.code_hint
       OR NEW.token_hash IS DISTINCT FROM OLD.token_hash
       OR NEW.invited_email IS DISTINCT FROM OLD.invited_email
       OR NEW.role IS DISTINCT FROM OLD.role
       OR NEW.max_uses IS DISTINCT FROM OLD.max_uses
       OR NEW.created_by IS DISTINCT FROM OLD.created_by
       OR NEW.created_at IS DISTINCT FROM OLD.created_at
       OR NEW.expires_at IS DISTINCT FROM OLD.expires_at
    THEN
      RAISE EXCEPTION 'IMMUTABLE_INVITATION_FIELDS';
    END IF;

    IF OLD.status <> 'pending' THEN
      RAISE EXCEPTION 'INVITATION_ALREADY_FINALIZED';
    END IF;

    IF NEW.status = 'revoked' THEN
      IF NEW.use_count IS DISTINCT FROM OLD.use_count
         OR NEW.accepted_by IS DISTINCT FROM OLD.accepted_by
         OR NEW.accepted_at IS DISTINCT FROM OLD.accepted_at
      THEN
        RAISE EXCEPTION 'INVALID_INVITATION_STATE_TRANSITION';
      END IF;
      IF v_uid IS NOT NULL THEN
        NEW.revoked_by := v_uid;
      END IF;
      NEW.revoked_at := COALESCE(NEW.revoked_at, pg_catalog.now());
      RETURN NEW;
    ELSIF NEW.status IN ('pending', 'accepted') THEN
      IF NEW.use_count <> OLD.use_count + 1
         OR NEW.accepted_by IS NULL
         OR NEW.accepted_at IS NULL
         OR NEW.revoked_by IS NOT NULL
         OR NEW.revoked_at IS NOT NULL
      THEN
        RAISE EXCEPTION 'INVALID_INVITATION_STATE_TRANSITION';
      END IF;
      RETURN NEW;
    ELSE
      RAISE EXCEPTION 'INVALID_INVITATION_STATE_TRANSITION';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.trg_guard_household_invitations() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_invitations_guard ON public.household_invitations;
CREATE TRIGGER trg_invitations_guard
  BEFORE INSERT OR UPDATE ON public.household_invitations
  FOR EACH ROW EXECUTE FUNCTION private.trg_guard_household_invitations();

-- RPC #2: hapus UPDATE mati status='expired' sebelum RAISE EXCEPTION (LOW-01)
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
    UPDATE public.household_members AS hm
    SET status = 'active',
        role = v_inv.role,
        joined_at = pg_catalog.now(),
        left_at = NULL
    WHERE hm.id = v_existing.id;
  ELSE
    INSERT INTO public.household_members (household_id, user_id, role, status)
    VALUES (v_inv.household_id, v_uid, v_inv.role, 'active');
  END IF;

  v_new_use_count := v_inv.use_count + 1;
  v_new_status := CASE
    WHEN v_new_use_count >= v_inv.max_uses THEN 'accepted'::public.invitation_status
    ELSE 'pending'::public.invitation_status
  END;

  UPDATE public.household_invitations AS i
  SET use_count = v_new_use_count,
      status = v_new_status,
      accepted_by = v_uid,
      accepted_at = pg_catalog.now()
  WHERE i.id = v_inv.id;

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

REVOKE ALL ON FUNCTION public.accept_household_invitation(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.accept_household_invitation(text, text) TO authenticated;

-- ===========================================================================
-- 5. HIGH-02 — Validasi Recalculation Split (Equal / Custom / Hamilton % BPS)
--    100% integer/BIGINT arithmetic, tie-breaker user_id::TEXT COLLATE "C" ASC
-- ===========================================================================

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
  v_sum_shares BIGINT := 0;
  v_sum_bps BIGINT := 0;
  v_item JSONB;
  v_raw_user TEXT;
  v_raw_amount TEXT;
  v_raw_bps TEXT;
  v_user_id UUID;
  v_share_amount BIGINT;
  v_bps INTEGER;
  v_mismatch_exists BOOLEAN := FALSE;
BEGIN
  IF p_amount IS NULL OR p_amount <= 0 OR p_amount > v_max THEN
    RAISE EXCEPTION 'AMOUNT_OUT_OF_RANGE';
  END IF;

  IF p_shares IS NULL OR pg_catalog.jsonb_typeof(p_shares) <> 'array' THEN
    RAISE EXCEPTION 'INVALID_SHARES_PAYLOAD';
  END IF;

  v_count := pg_catalog.jsonb_array_length(p_shares);
  IF v_count < 1 THEN
    RAISE EXCEPTION 'INVALID_SHARES_PAYLOAD';
  END IF;

  -- Pass 1: validasi struktur JSON, tipe integer murni, batas nominal, keanggotaan aktif, dan duplikasi
  FOR v_item IN SELECT pg_catalog.jsonb_array_elements(p_shares)
  LOOP
    IF pg_catalog.jsonb_typeof(v_item) <> 'object' THEN
      RAISE EXCEPTION 'INVALID_SHARES_PAYLOAD';
    END IF;

    v_raw_user := v_item ->> 'user_id';
    v_raw_amount := v_item ->> 'share_amount';

    IF v_raw_user IS NULL OR pg_catalog.jsonb_typeof(v_item -> 'user_id') <> 'string' THEN
      RAISE EXCEPTION 'INVALID_SHARES_PAYLOAD';
    END IF;

    IF v_raw_amount IS NULL
       OR pg_catalog.jsonb_typeof(v_item -> 'share_amount') NOT IN ('string', 'number')
       OR v_raw_amount !~ '^[0-9]+$'
    THEN
      RAISE EXCEPTION 'INVALID_SHARES_PAYLOAD';
    END IF;

    v_user_id := v_raw_user::UUID;
    v_share_amount := v_raw_amount::BIGINT;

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
      IF NOT (v_item ? 'percentage_bps')
         OR pg_catalog.jsonb_typeof(v_item -> 'percentage_bps') NOT IN ('string', 'number')
      THEN
        RAISE EXCEPTION 'PERCENTAGE_SUM_INVALID';
      END IF;
      v_raw_bps := v_item ->> 'percentage_bps';
      IF v_raw_bps !~ '^[0-9]+$' THEN
        RAISE EXCEPTION 'PERCENTAGE_SUM_INVALID';
      END IF;
      v_bps := v_raw_bps::INTEGER;
      IF v_bps < 0 OR v_bps > 10000 THEN
        RAISE EXCEPTION 'PERCENTAGE_OUT_OF_RANGE';
      END IF;
      v_sum_bps := v_sum_bps + v_bps::BIGINT;
    ELSE
      IF (v_item ? 'percentage_bps') AND pg_catalog.jsonb_typeof(v_item -> 'percentage_bps') <> 'null' THEN
        RAISE EXCEPTION 'INVALID_SHARES_PAYLOAD';
      END IF;
    END IF;

    v_sum_shares := v_sum_shares + v_share_amount;
  END LOOP;

  SELECT COUNT(DISTINCT ((item ->> 'user_id')::UUID))::INTEGER
  INTO v_distinct_count
  FROM pg_catalog.jsonb_array_elements(p_shares) AS item;

  IF v_distinct_count <> v_count THEN
    RAISE EXCEPTION 'DUPLICATE_SHARE_PARTICIPANT';
  END IF;

  IF v_sum_shares <> p_amount THEN
    RAISE EXCEPTION 'SHARE_SUM_MISMATCH';
  END IF;

  IF p_split_method = 'percentage' AND v_sum_bps <> 10000 THEN
    RAISE EXCEPTION 'PERCENTAGE_SUM_INVALID';
  END IF;

  -- Pass 2: hitung ulang & verifikasi eksak per baris (equal & percentage Hamilton)
  IF p_split_method = 'equal' THEN
    WITH parsed AS (
      SELECT
        (item ->> 'user_id')::UUID AS uid,
        (item ->> 'share_amount')::BIGINT AS submitted_share
      FROM pg_catalog.jsonb_array_elements(p_shares) AS item
    ),
    expected AS (
      SELECT
        p.uid,
        p.submitted_share,
        (p_amount / v_count::BIGINT)
          + CASE
              WHEN (ROW_NUMBER() OVER (ORDER BY (p.uid::TEXT) COLLATE "C" ASC) - 1) < (p_amount % v_count::BIGINT)
              THEN 1::BIGINT
              ELSE 0::BIGINT
            END AS expected_share
      FROM parsed p
    )
    SELECT EXISTS (
      SELECT 1
      FROM expected e
      WHERE e.submitted_share <> e.expected_share
    ) INTO v_mismatch_exists;

    IF v_mismatch_exists THEN
      RAISE EXCEPTION 'SHARE_CALCULATION_MISMATCH';
    END IF;
  ELSIF p_split_method = 'percentage' THEN
    WITH parsed AS (
      SELECT
        (item ->> 'user_id')::UUID AS uid,
        (item ->> 'share_amount')::BIGINT AS submitted_share,
        (item ->> 'percentage_bps')::BIGINT AS bps
      FROM pg_catalog.jsonb_array_elements(p_shares) AS item
    ),
    hamilton_base AS (
      SELECT
        p.uid,
        p.submitted_share,
        p.bps,
        (p_amount * p.bps) / 10000::BIGINT AS floor_share,
        (p_amount * p.bps) % 10000::BIGINT AS rem
      FROM parsed p
    ),
    hamilton_ranked AS (
      SELECT
        hb.uid,
        hb.submitted_share,
        hb.bps,
        hb.floor_share,
        (p_amount - SUM(hb.floor_share) OVER ()) AS leftover,
        ROW_NUMBER() OVER (ORDER BY hb.rem DESC, (hb.uid::TEXT) COLLATE "C" ASC) - 1 AS prio_idx
      FROM hamilton_base hb
    ),
    expected AS (
      SELECT
        hr.uid,
        hr.submitted_share,
        hr.bps,
        hr.floor_share + CASE WHEN hr.prio_idx < hr.leftover THEN 1::BIGINT ELSE 0::BIGINT END AS expected_share
      FROM hamilton_ranked hr
    )
    SELECT EXISTS (
      SELECT 1
      FROM expected e
      WHERE e.submitted_share <> e.expected_share
         OR (e.bps = 0 AND e.expected_share <> 0)
    ) INTO v_mismatch_exists;

    IF v_mismatch_exists THEN
      RAISE EXCEPTION 'SHARE_CALCULATION_MISMATCH';
    END IF;
  END IF;

  -- Pass 3: insert deterministik terurut user_id::TEXT COLLATE "C" ASC
  INSERT INTO public.expense_shares (expense_id, household_id, user_id, share_amount, percentage_bps)
  SELECT
    p_expense_id,
    p_household_id,
    (item ->> 'user_id')::UUID AS uid,
    (item ->> 'share_amount')::BIGINT AS share_amount,
    CASE
      WHEN p_split_method = 'percentage' THEN (item ->> 'percentage_bps')::INTEGER
      ELSE NULL
    END AS percentage_bps
  FROM pg_catalog.jsonb_array_elements(p_shares) AS item
  ORDER BY ((item ->> 'user_id')::UUID)::TEXT COLLATE "C" ASC;
END;
$$;

REVOKE ALL ON FUNCTION private.insert_validated_expense_shares(uuid, uuid, bigint, public.split_method_type, jsonb) FROM PUBLIC, anon, authenticated;

-- ===========================================================================
-- 6. HIGH-03 & LOW-03 — Konvergensi Kanonis Fungsi Hot-Patched ke schema_migrations
-- ===========================================================================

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

  UPDATE public.household_members AS hm
  SET status = 'inactive',
      left_at = v_left_at
  WHERE hm.id = v_target.id;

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

REVOKE ALL ON FUNCTION public.deactivate_or_leave_member(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.deactivate_or_leave_member(uuid, uuid) TO authenticated;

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

REVOKE ALL ON FUNCTION public.record_settlement(uuid, uuid, uuid, bigint, date, text, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_settlement(uuid, uuid, uuid, bigint, date, text, text, uuid) TO authenticated;

-- RPC #13: tambahkan cek created_by = v_uid pada replay idempotency (LOW-03)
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

  SELECT * INTO v_existing_rev
  FROM public.settlements s
  WHERE s.idempotency_key = p_idempotency_key;

  IF FOUND THEN
    IF v_existing_rev.entry_type = 'reversal'
       AND v_existing_rev.reversal_of_id = p_settlement_id
       AND v_existing_rev.household_id = v_orig.household_id
       AND v_existing_rev.created_by = v_uid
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

  UPDATE public.settlements AS s
  SET reversed_at = v_now,
      reversed_by = v_uid,
      reversal_reason = v_reason
  WHERE s.id = v_orig.id;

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

REVOKE ALL ON FUNCTION public.reverse_completed_settlement(uuid, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reverse_completed_settlement(uuid, text, uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
