-- Migration: 00008_phase2b_profile_system_column_guards.sql
-- KosMate v1.2 (Phase 2B) — Hardening hak akses kolom & trigger kolom sistem pada
-- public.profiles dan public.profile_sensitive_details:
--   1. Column-level GRANT untuk role authenticated (mencabut UPDATE langsung pada
--      id, user_id, created_at, updated_at sehingga ditolak SQLSTATE 42501).
--   2. Batas panjang nama tampilan 2..100 karakter di constraint & handle_new_user().
--   3. Trigger guard untuk validasi format nomor telepon, panjang payment_info,
--      immutability kolom sistem, serta pencegahan penyetelan active_household_id
--      ke household yang bukan keanggotaan aktif pengguna.
--
-- CATATAN: Migrasi ini bersifat maju (non-destructive) dan tidak mengubah 00001-00007.

-- ===========================================================================
-- 1. Column-level least-privilege GRANT pada profiles & profile_sensitive_details
-- ===========================================================================

REVOKE UPDATE ON public.profiles FROM PUBLIC, anon, authenticated;
GRANT UPDATE (full_name) ON public.profiles TO authenticated;

REVOKE INSERT, UPDATE ON public.profile_sensitive_details FROM PUBLIC, anon, authenticated;
GRANT INSERT (
  user_id,
  phone,
  payment_info,
  active_household_id,
  phone_visibility,
  payment_info_visibility
) ON public.profile_sensitive_details TO authenticated;
GRANT UPDATE (
  phone,
  payment_info,
  active_household_id,
  phone_visibility,
  payment_info_visibility
) ON public.profile_sensitive_details TO authenticated;

-- ===========================================================================
-- 2. Batas panjang full_name (2..100) pada constraint & trigger signup
-- ===========================================================================

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_full_name_check;

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_full_name_check
  CHECK (pg_catalog.char_length(pg_catalog.btrim(full_name)) BETWEEN 2 AND 100);

CREATE OR REPLACE FUNCTION private.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_full_name TEXT;
BEGIN
  v_full_name := COALESCE(
    NULLIF(pg_catalog.btrim(NEW.raw_user_meta_data ->> 'full_name'), ''),
    NULLIF(pg_catalog.split_part(COALESCE(NEW.email, ''), '@', 1), ''),
    'Pengguna'
  );
  v_full_name := pg_catalog.btrim(pg_catalog.left(v_full_name, 100));
  IF pg_catalog.char_length(v_full_name) < 2 THEN
    v_full_name := 'Pengguna KosMate';
  END IF;

  INSERT INTO public.profiles (id, full_name)
  VALUES (NEW.id, v_full_name)
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.profile_sensitive_details (user_id)
  VALUES (NEW.id)
  ON CONFLICT (user_id) DO NOTHING;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.handle_new_user() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.handle_new_user() TO supabase_auth_admin;

-- ===========================================================================
-- 3. Trigger guard defense-in-depth untuk profiles & profile_sensitive_details
--    (nama trigger urut alfabetis sebelum trg_*_updated_at)
-- ===========================================================================

CREATE OR REPLACE FUNCTION private.trg_guard_profiles_and_privacy()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  IF TG_TABLE_NAME = 'profiles' THEN
    NEW.full_name := pg_catalog.btrim(COALESCE(NEW.full_name, ''));
    IF pg_catalog.char_length(NEW.full_name) < 2
       OR pg_catalog.char_length(NEW.full_name) > 100
    THEN
      RAISE EXCEPTION 'INVALID_PROFILE_NAME';
    END IF;

    IF TG_OP = 'INSERT' THEN
      NEW.created_at := COALESCE(NEW.created_at, pg_catalog.now());
      NEW.updated_at := pg_catalog.now();
    ELSIF TG_OP = 'UPDATE' THEN
      IF NEW.id IS DISTINCT FROM OLD.id
         OR NEW.created_at IS DISTINCT FROM OLD.created_at
      THEN
        RAISE EXCEPTION 'IMMUTABLE_PROFILE_SYSTEM_FIELDS';
      END IF;
    END IF;

    RETURN NEW;
  END IF;

  IF TG_TABLE_NAME = 'profile_sensitive_details' THEN
    NEW.phone := NULLIF(pg_catalog.btrim(COALESCE(NEW.phone, '')), '');
    NEW.payment_info := NULLIF(pg_catalog.btrim(COALESCE(NEW.payment_info, '')), '');

    IF NEW.phone IS NOT NULL AND (
      pg_catalog.char_length(NEW.phone) < 8
      OR pg_catalog.char_length(NEW.phone) > 24
      OR NEW.phone !~ '^[0-9+()\-\.\s]+$'
      OR pg_catalog.char_length(pg_catalog.regexp_replace(NEW.phone, '[^0-9]', '', 'g')) < 8
    ) THEN
      RAISE EXCEPTION 'INVALID_PHONE_FORMAT';
    END IF;

    IF NEW.payment_info IS NOT NULL AND pg_catalog.char_length(NEW.payment_info) > 200 THEN
      RAISE EXCEPTION 'INVALID_PAYMENT_INFO_LENGTH';
    END IF;

    IF TG_OP = 'INSERT' THEN
      NEW.created_at := pg_catalog.now();
      NEW.updated_at := pg_catalog.now();
    ELSIF TG_OP = 'UPDATE' THEN
      IF NEW.user_id IS DISTINCT FROM OLD.user_id
         OR NEW.created_at IS DISTINCT FROM OLD.created_at
      THEN
        RAISE EXCEPTION 'IMMUTABLE_PROFILE_SYSTEM_FIELDS';
      END IF;
    END IF;

    IF NEW.active_household_id IS NOT NULL AND (
      TG_OP = 'INSERT' OR NEW.active_household_id IS DISTINCT FROM OLD.active_household_id
    ) THEN
      IF NOT EXISTS (
        SELECT 1
        FROM public.household_members hm
        WHERE hm.household_id = NEW.active_household_id
          AND hm.user_id = NEW.user_id
          AND hm.status = 'active'
      ) THEN
        RAISE EXCEPTION 'FORBIDDEN_ACTIVE_HOUSEHOLD';
      END IF;
    END IF;

    RETURN NEW;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.trg_guard_profiles_and_privacy() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_profiles_guard ON public.profiles;
CREATE TRIGGER trg_profiles_guard
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION private.trg_guard_profiles_and_privacy();

DROP TRIGGER IF EXISTS trg_psd_guard ON public.profile_sensitive_details;
CREATE TRIGGER trg_psd_guard
  BEFORE INSERT OR UPDATE ON public.profile_sensitive_details
  FOR EACH ROW EXECUTE FUNCTION private.trg_guard_profiles_and_privacy();

NOTIFY pgrst, 'reload schema';
