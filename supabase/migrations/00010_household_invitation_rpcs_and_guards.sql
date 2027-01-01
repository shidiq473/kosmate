-- Migration: 00010_household_invitation_rpcs_and_guards.sql
-- KosMate v1.2 (Phase 2D) — Dedicated invitation RPCs & database-level hardening:
--   1. Memperketat private.trg_guard_household_invitations(): single-use (max_uses = 1),
--      batas masa berlaku maksimum 30 hari, serta normalisasi & validasi invited_email.
--   2. RPC public.create_household_invitation(...) — khusus admin, hitung expires_at
--      dengan pg_catalog.now(), cegah undangan ke email yang sudah menjadi anggota aktif.
--   3. RPC public.revoke_household_invitation(...) — khusus admin, FOR UPDATE lock.
--   4. RPC public.preview_household_invitation(...) — STABLE preview metadata minimal
--      secara aman bagi pengguna terautentikasi tanpa melemahkan RLS (NULL metadata untuk
--      not_found/revoked/already_used/expired/email_mismatch; household_id NULL pada valid).
--   5. Upgrade public.accept_household_invitation(...) — pisahkan error terminal
--      INVITATION_REVOKED / INVITATION_ALREADY_USED (mempertahankan substring
--      INVITATION_NOT_ACTIVE untuk kompatibilitas AUD-TEST-05) & single-use strict.
--
-- CATATAN: Migrasi ini bersifat maju (non-destructive), TANPA tabel/kolom baru,
-- tidak mengubah migrasi 00001-00009, dan mempertahankan RLS insert/update admin
-- pada public.household_invitations agar pengujian regresi Phase 1 tetap utuh.

-- ===========================================================================
-- 1. Hardening trigger guard public.household_invitations (INSERT + UPDATE)
-- ===========================================================================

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
    NEW.invited_email := NULLIF(
      pg_catalog.lower(pg_catalog.btrim(COALESCE(NEW.invited_email, ''))),
      ''
    );

    IF NEW.invited_email IS NOT NULL AND (
      pg_catalog.char_length(NEW.invited_email) < 5
      OR pg_catalog.char_length(NEW.invited_email) > 254
      OR NEW.invited_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'
    ) THEN
      RAISE EXCEPTION 'INVALID_INVITED_EMAIL';
    END IF;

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

    IF NEW.max_uses <> 1 THEN
      RAISE EXCEPTION 'SINGLE_USE_INVITATION_REQUIRED';
    END IF;

    IF NEW.expires_at > (pg_catalog.now() + INTERVAL '30 days') THEN
      RAISE EXCEPTION 'INVITATION_EXPIRY_OUT_OF_RANGE';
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

-- ===========================================================================
-- 2. RPC Baru: public.create_household_invitation (khusus admin)
-- ===========================================================================

CREATE OR REPLACE FUNCTION public.create_household_invitation(
  p_household_id UUID,
  p_code_hash TEXT,
  p_code_hint TEXT,
  p_token_hash TEXT,
  p_role public.household_role DEFAULT 'member',
  p_invited_email TEXT DEFAULT NULL,
  p_expires_in_hours INTEGER DEFAULT 168
)
RETURNS TABLE(invitation_id UUID, expires_at TIMESTAMPTZ)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_code_hash TEXT := NULLIF(pg_catalog.lower(pg_catalog.btrim(COALESCE(p_code_hash, ''))), '');
  v_token_hash TEXT := NULLIF(pg_catalog.lower(pg_catalog.btrim(COALESCE(p_token_hash, ''))), '');
  v_code_hint TEXT := NULLIF(pg_catalog.btrim(COALESCE(p_code_hint, '')), '');
  v_invited_email TEXT := NULLIF(pg_catalog.lower(pg_catalog.btrim(COALESCE(p_invited_email, ''))), '');
  v_expires_at TIMESTAMPTZ;
  v_inv_id UUID;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;

  IF p_household_id IS NULL OR NOT private.is_household_admin(p_household_id) THEN
    RAISE EXCEPTION 'FORBIDDEN_ADMIN_ONLY';
  END IF;

  IF v_code_hash IS NULL
     OR v_token_hash IS NULL
     OR v_code_hash !~ '^[a-f0-9]{64}$'
     OR v_token_hash !~ '^[a-f0-9]{64}$'
     OR v_code_hash = v_token_hash
  THEN
    RAISE EXCEPTION 'INVALID_INVITATION_HASH';
  END IF;

  IF v_code_hint IS NULL
     OR pg_catalog.char_length(v_code_hint) < 4
     OR pg_catalog.char_length(v_code_hint) > 20
     OR v_code_hint !~ '[•*]'
  THEN
    RAISE EXCEPTION 'INVALID_CODE_HINT';
  END IF;

  IF p_role IS NULL THEN
    RAISE EXCEPTION 'INVALID_INVITATION_ROLE';
  END IF;

  IF p_expires_in_hours IS NULL OR p_expires_in_hours < 1 OR p_expires_in_hours > 720 THEN
    RAISE EXCEPTION 'INVITATION_EXPIRY_OUT_OF_RANGE';
  END IF;

  IF v_invited_email IS NOT NULL THEN
    IF pg_catalog.char_length(v_invited_email) < 5
       OR pg_catalog.char_length(v_invited_email) > 254
       OR v_invited_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'
    THEN
      RAISE EXCEPTION 'INVALID_INVITED_EMAIL';
    END IF;

    IF EXISTS (
      SELECT 1
      FROM public.household_members hm
      INNER JOIN auth.users u ON u.id = hm.user_id
      WHERE hm.household_id = p_household_id
        AND hm.status = 'active'
        AND pg_catalog.lower(pg_catalog.btrim(COALESCE(u.email, ''))) = v_invited_email
    ) THEN
      RAISE EXCEPTION 'INVITEE_ALREADY_ACTIVE_MEMBER';
    END IF;
  END IF;

  v_expires_at := pg_catalog.now() + pg_catalog.make_interval(hours => p_expires_in_hours);

  INSERT INTO public.household_invitations (
    household_id,
    code_hash,
    code_hint,
    token_hash,
    invited_email,
    role,
    status,
    max_uses,
    use_count,
    created_by,
    expires_at
  )
  VALUES (
    p_household_id,
    v_code_hash,
    v_code_hint,
    v_token_hash,
    v_invited_email,
    p_role,
    'pending',
    1,
    0,
    v_uid,
    v_expires_at
  )
  RETURNING id INTO v_inv_id;

  RETURN QUERY SELECT v_inv_id, v_expires_at;
END;
$$;

REVOKE ALL ON FUNCTION public.create_household_invitation(uuid, text, text, text, public.household_role, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_household_invitation(uuid, text, text, text, public.household_role, text, integer) TO authenticated;

-- ===========================================================================
-- 3. RPC Baru: public.revoke_household_invitation (khusus admin, FOR UPDATE)
-- ===========================================================================

CREATE OR REPLACE FUNCTION public.revoke_household_invitation(
  p_household_id UUID,
  p_invitation_id UUID
)
RETURNS TABLE(
  invitation_id UUID,
  status public.invitation_status,
  revoked_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_inv public.household_invitations%ROWTYPE;
  v_now TIMESTAMPTZ := pg_catalog.now();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;

  IF p_household_id IS NULL OR NOT private.is_household_admin(p_household_id) THEN
    RAISE EXCEPTION 'FORBIDDEN_ADMIN_ONLY';
  END IF;

  SELECT * INTO v_inv
  FROM public.household_invitations i
  WHERE i.id = p_invitation_id
    AND i.household_id = p_household_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'INVITATION_NOT_FOUND';
  END IF;

  IF v_inv.status <> 'pending' THEN
    RAISE EXCEPTION 'INVITATION_ALREADY_FINALIZED';
  END IF;

  IF v_inv.expires_at <= v_now THEN
    RAISE EXCEPTION 'INVITATION_EXPIRED';
  END IF;

  UPDATE public.household_invitations AS i
  SET status = 'revoked',
      revoked_by = v_uid,
      revoked_at = v_now
  WHERE i.id = v_inv.id;

  RETURN QUERY SELECT v_inv.id, 'revoked'::public.invitation_status, v_now;
END;
$$;

REVOKE ALL ON FUNCTION public.revoke_household_invitation(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_household_invitation(uuid, uuid) TO authenticated;

-- ===========================================================================
-- 4. RPC Baru: public.preview_household_invitation (STABLE, privacy-strict)
-- ===========================================================================

CREATE OR REPLACE FUNCTION public.preview_household_invitation(
  p_token_hash TEXT DEFAULT NULL,
  p_code_hash TEXT DEFAULT NULL
)
RETURNS TABLE(
  preview_status TEXT,
  household_id UUID,
  household_name TEXT,
  household_timezone TEXT,
  assigned_role public.household_role,
  inviter_name TEXT,
  expires_at TIMESTAMPTZ,
  email_restricted BOOLEAN
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_token_hash TEXT := NULLIF(pg_catalog.lower(pg_catalog.btrim(COALESCE(p_token_hash, ''))), '');
  v_code_hash TEXT := NULLIF(pg_catalog.lower(pg_catalog.btrim(COALESCE(p_code_hash, ''))), '');
  v_inv public.household_invitations%ROWTYPE;
  v_user_email TEXT;
  v_member_role public.household_role;
  v_hh_name TEXT;
  v_hh_tz TEXT;
  v_inviter_name TEXT;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;

  IF (v_token_hash IS NULL AND v_code_hash IS NULL)
     OR (v_token_hash IS NOT NULL AND v_code_hash IS NOT NULL)
  THEN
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
    WHERE i.token_hash = v_token_hash;
  ELSE
    SELECT * INTO v_inv
    FROM public.household_invitations i
    WHERE i.code_hash = v_code_hash;
  END IF;

  IF NOT FOUND THEN
    RETURN QUERY SELECT
      'not_found'::TEXT,
      NULL::UUID,
      NULL::TEXT,
      NULL::TEXT,
      NULL::public.household_role,
      NULL::TEXT,
      NULL::TIMESTAMPTZ,
      FALSE;
    RETURN;
  END IF;

  IF v_inv.status = 'revoked' THEN
    RETURN QUERY SELECT
      'revoked'::TEXT,
      NULL::UUID,
      NULL::TEXT,
      NULL::TEXT,
      NULL::public.household_role,
      NULL::TEXT,
      NULL::TIMESTAMPTZ,
      FALSE;
    RETURN;
  END IF;

  IF v_inv.status <> 'pending'
     OR v_inv.use_count >= 1
     OR v_inv.use_count >= v_inv.max_uses
  THEN
    RETURN QUERY SELECT
      'already_used'::TEXT,
      NULL::UUID,
      NULL::TEXT,
      NULL::TEXT,
      NULL::public.household_role,
      NULL::TEXT,
      NULL::TIMESTAMPTZ,
      FALSE;
    RETURN;
  END IF;

  IF v_inv.expires_at <= pg_catalog.now() THEN
    RETURN QUERY SELECT
      'expired'::TEXT,
      NULL::UUID,
      NULL::TEXT,
      NULL::TEXT,
      NULL::public.household_role,
      NULL::TEXT,
      NULL::TIMESTAMPTZ,
      FALSE;
    RETURN;
  END IF;

  IF v_inv.invited_email IS NOT NULL THEN
    SELECT pg_catalog.lower(pg_catalog.btrim(u.email))
    INTO v_user_email
    FROM auth.users u
    WHERE u.id = v_uid;

    IF v_user_email IS NULL
       OR v_user_email <> pg_catalog.lower(pg_catalog.btrim(v_inv.invited_email))
    THEN
      RETURN QUERY SELECT
        'email_mismatch'::TEXT,
        NULL::UUID,
        NULL::TEXT,
        NULL::TEXT,
        NULL::public.household_role,
        NULL::TEXT,
        NULL::TIMESTAMPTZ,
        TRUE;
      RETURN;
    END IF;
  END IF;

  SELECT h.name, h.timezone
  INTO v_hh_name, v_hh_tz
  FROM public.households h
  WHERE h.id = v_inv.household_id;

  SELECT p.full_name
  INTO v_inviter_name
  FROM public.profiles p
  WHERE p.id = v_inv.created_by;

  SELECT hm.role
  INTO v_member_role
  FROM public.household_members hm
  WHERE hm.household_id = v_inv.household_id
    AND hm.user_id = v_uid
    AND hm.status = 'active';

  IF FOUND THEN
    RETURN QUERY SELECT
      'already_member'::TEXT,
      v_inv.household_id,
      v_hh_name,
      v_hh_tz,
      v_member_role,
      v_inviter_name,
      v_inv.expires_at,
      (v_inv.invited_email IS NOT NULL);
    RETURN;
  END IF;

  -- Untuk status 'valid', sengaja JANGAN mengekspos household_id internal sebelum acceptance.
  RETURN QUERY SELECT
    'valid'::TEXT,
    NULL::UUID,
    v_hh_name,
    v_hh_tz,
    v_inv.role,
    v_inviter_name,
    v_inv.expires_at,
    (v_inv.invited_email IS NOT NULL);
END;
$$;

REVOKE ALL ON FUNCTION public.preview_household_invitation(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.preview_household_invitation(text, text) TO authenticated;

-- ===========================================================================
-- 5. Upgrade RPC #2: public.accept_household_invitation (pesan terminal spesifik
--    & strict single-use; substring INVITATION_NOT_ACTIVE tetap dipertahankan)
-- ===========================================================================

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

  IF (v_token_hash IS NULL AND v_code_hash IS NULL)
     OR (v_token_hash IS NOT NULL AND v_code_hash IS NOT NULL)
  THEN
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

  IF v_inv.status = 'revoked' THEN
    RAISE EXCEPTION 'INVITATION_REVOKED (INVITATION_NOT_ACTIVE)';
  END IF;

  IF v_inv.status = 'accepted'
     OR v_inv.use_count >= 1
     OR v_inv.use_count >= v_inv.max_uses
  THEN
    RAISE EXCEPTION 'INVITATION_ALREADY_USED (INVITATION_NOT_ACTIVE)';
  END IF;

  IF v_inv.status <> 'pending' THEN
    RAISE EXCEPTION 'INVITATION_NOT_ACTIVE';
  END IF;

  IF v_inv.expires_at <= pg_catalog.now() THEN
    RAISE EXCEPTION 'INVITATION_EXPIRED';
  END IF;

  IF v_inv.invited_email IS NOT NULL THEN
    SELECT pg_catalog.lower(pg_catalog.btrim(u.email))
    INTO v_user_email
    FROM auth.users u
    WHERE u.id = v_uid;

    IF v_user_email IS NULL
       OR v_user_email <> pg_catalog.lower(pg_catalog.btrim(v_inv.invited_email))
    THEN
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

  v_new_use_count := 1;
  v_new_status := 'accepted'::public.invitation_status;

  UPDATE public.household_invitations AS i
  SET use_count = v_new_use_count,
      status = v_new_status,
      accepted_by = v_uid,
      accepted_at = pg_catalog.now()
  WHERE i.id = v_inv.id;

  INSERT INTO public.profile_sensitive_details (user_id, active_household_id)
  VALUES (v_uid, v_inv.household_id)
  ON CONFLICT (user_id) DO UPDATE
    SET active_household_id = EXCLUDED.active_household_id;

  INSERT INTO public.audit_logs (
    household_id,
    actor_id,
    action,
    entity_type,
    entity_id,
    after_state
  )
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

NOTIFY pgrst, 'reload schema';
