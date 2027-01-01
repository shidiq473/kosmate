-- Migration: 00009_household_creation_idempotency.sql
-- KosMate v1.2 (Phase 2C Remediation) — Hardening idempotency, fingerprint payload,
-- transaction-level concurrency control, dan duplicate suppression 60 detik berbasis
-- PostgreSQL untuk public.create_household_with_admin.
--
-- Mengatasi seluruh temuan audit IDEM-01..05 secara non-destruktif tanpa mengubah
-- migrasi 00001-00008 maupun data historis yang sudah ada.
--
-- Catatan desain:
--   1. Mekanisme 1 (Idempotency Key) disimpan persisten di
--      private.household_creation_idempotency (PK: user_id, idempotency_key;
--      UNIQUE: household_id). Key tidak dihapus agar retry pasca-commit selalu
--      mengembalikan household_id semula (replayed = TRUE).
--   2. Payload mismatch pada key yang sama ditolak dengan IDEMPOTENCY_KEY_CONFLICT.
--   3. Mekanisme 2 (Duplicate Suppression 60 detik) berjalan terpisah di dalam
--      pg_advisory_xact_lock per user menggunakan pg_catalog.now() PostgreSQL
--      dan fingerprint normalisasi deterministik (case-insensitive pada teks,
--      exact IANA pada timezone) -> DUPLICATE_HOUSEHOLD_REQUEST.
--   4. Signature lama 4-argumen di-drop sebelum membuat signature 5-argumen
--      (p_idempotency_key UUID DEFAULT NULL) guna mencegah overload ambiguity 42725
--      pada PostgREST sekaligus menjaga kompatibilitas pemanggil lama.

-- ===========================================================================
-- 1. Advisory lock helper per pengguna untuk serialisasi household creation
-- ===========================================================================

CREATE OR REPLACE FUNCTION private.acquire_user_household_create_lock(
  p_user_id UUID
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  -- Namespace terpisah (202602) agar tidak bentrok dengan ledger lock household (202601).
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_user_id::TEXT, 202602)
  );
END;
$$;

REVOKE ALL ON FUNCTION private.acquire_user_household_create_lock(uuid) FROM PUBLIC, anon, authenticated;

-- ===========================================================================
-- 2. Helper encoding & SHA-256 fingerprint deterministik (identik dgn TS)
-- ===========================================================================

CREATE OR REPLACE FUNCTION private.encode_household_fp_field(
  p_val TEXT
)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT CASE
    WHEN p_val IS NULL THEN 'N;'
    ELSE 'S' || pg_catalog.char_length(p_val)::TEXT || ':' || p_val || ';'
  END;
$$;

REVOKE ALL ON FUNCTION private.encode_household_fp_field(text) FROM PUBLIC, anon, authenticated;

-- Case-preserving canonical fingerprint untuk validasi kesamaan payload pada idempotency_key.
CREATE OR REPLACE FUNCTION private.compute_household_payload_fingerprint(
  p_name TEXT,
  p_description TEXT,
  p_address TEXT,
  p_timezone TEXT
)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT pg_catalog.encode(
    extensions.digest(
      'v1|'
      || private.encode_household_fp_field(
           NULLIF(
             pg_catalog.btrim(
               pg_catalog.regexp_replace(COALESCE(p_name, ''), '[ \t\n\r\f\v]+', ' ', 'g')
             ),
             ''
           )
         )
      || private.encode_household_fp_field(
           NULLIF(
             pg_catalog.btrim(COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_timezone, '')), ''), 'Asia/Jakarta')),
             ''
           )
         )
      || private.encode_household_fp_field(
           NULLIF(
             pg_catalog.btrim(
               pg_catalog.regexp_replace(COALESCE(p_address, ''), '[ \t\n\r\f\v]+', ' ', 'g')
             ),
             ''
           )
         )
      || private.encode_household_fp_field(
           NULLIF(
             pg_catalog.btrim(
               pg_catalog.regexp_replace(COALESCE(p_description, ''), '[ \t\n\r\f\v]+', ' ', 'g')
             ),
             ''
           )
         ),
      'sha256'::TEXT
    ),
    'hex'
  );
$$;

REVOKE ALL ON FUNCTION private.compute_household_payload_fingerprint(text, text, text, text) FROM PUBLIC, anon, authenticated;

-- Case-insensitive teks + exact timezone fingerprint untuk duplicate suppression 60 detik.
CREATE OR REPLACE FUNCTION private.compute_household_dedup_fingerprint(
  p_name TEXT,
  p_description TEXT,
  p_address TEXT,
  p_timezone TEXT
)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT pg_catalog.encode(
    extensions.digest(
      'v1|'
      || private.encode_household_fp_field(
           pg_catalog.lower(
             NULLIF(
               pg_catalog.btrim(
                 pg_catalog.regexp_replace(COALESCE(p_name, ''), '[ \t\n\r\f\v]+', ' ', 'g')
               ),
               ''
             )
           )
         )
      || private.encode_household_fp_field(
           NULLIF(
             pg_catalog.btrim(COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_timezone, '')), ''), 'Asia/Jakarta')),
             ''
           )
         )
      || private.encode_household_fp_field(
           pg_catalog.lower(
             NULLIF(
               pg_catalog.btrim(
                 pg_catalog.regexp_replace(COALESCE(p_address, ''), '[ \t\n\r\f\v]+', ' ', 'g')
               ),
               ''
             )
           )
         )
      || private.encode_household_fp_field(
           pg_catalog.lower(
             NULLIF(
               pg_catalog.btrim(
                 pg_catalog.regexp_replace(COALESCE(p_description, ''), '[ \t\n\r\f\v]+', ' ', 'g')
               ),
               ''
             )
           )
         ),
      'sha256'::TEXT
    ),
    'hex'
  );
$$;

REVOKE ALL ON FUNCTION private.compute_household_dedup_fingerprint(text, text, text, text) FROM PUBLIC, anon, authenticated;

-- ===========================================================================
-- 3. Tabel persisten idempotency key pada schema private (bukan public)
-- ===========================================================================

CREATE TABLE IF NOT EXISTS private.household_creation_idempotency (
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  idempotency_key UUID NOT NULL,
  household_id UUID NOT NULL REFERENCES public.households(id) ON DELETE CASCADE,
  payload_fingerprint TEXT NOT NULL CHECK (payload_fingerprint ~ '^[a-f0-9]{64}$'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  CONSTRAINT household_creation_idempotency_pkey PRIMARY KEY (user_id, idempotency_key),
  CONSTRAINT household_creation_idempotency_household_unique UNIQUE (household_id)
);

ALTER TABLE private.household_creation_idempotency ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE private.household_creation_idempotency FROM PUBLIC, anon, authenticated;

-- Index pendukung query duplicate suppression 60 detik per creator.
CREATE INDEX IF NOT EXISTS idx_households_created_by_created_at
  ON public.households (created_by, created_at DESC);

-- ===========================================================================
-- 4. Upgrade RPC #1: public.create_household_with_admin (5 argumen)
--    Drop signature lama 4-argumen agar bebas overload ambiguity PostgREST.
-- ===========================================================================

DROP FUNCTION IF EXISTS public.create_household_with_admin(text, text, text, text);

CREATE OR REPLACE FUNCTION public.create_household_with_admin(
  p_name TEXT,
  p_description TEXT DEFAULT NULL,
  p_address TEXT DEFAULT NULL,
  p_timezone TEXT DEFAULT 'Asia/Jakarta',
  p_idempotency_key UUID DEFAULT NULL
)
RETURNS TABLE(household_id UUID, replayed BOOLEAN)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_name TEXT;
  v_tz TEXT;
  v_desc TEXT;
  v_addr TEXT;
  v_payload_fp TEXT;
  v_dedup_fp TEXT;
  v_existing RECORD;
  v_hh_id UUID;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;

  -- Normalisasi & validasi input deterministik
  v_name := pg_catalog.btrim(
    pg_catalog.regexp_replace(COALESCE(p_name, ''), '[ \t\n\r\f\v]+', ' ', 'g')
  );
  IF pg_catalog.char_length(v_name) < 2 OR pg_catalog.char_length(v_name) > 100 THEN
    RAISE EXCEPTION 'INVALID_HOUSEHOLD_NAME';
  END IF;

  v_tz := pg_catalog.btrim(COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_timezone, '')), ''), 'Asia/Jakarta'));
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_timezone_names tn WHERE tn.name = v_tz
  ) THEN
    RAISE EXCEPTION 'INVALID_TIMEZONE';
  END IF;

  v_desc := NULLIF(pg_catalog.btrim(COALESCE(p_description, '')), '');
  v_addr := NULLIF(pg_catalog.btrim(COALESCE(p_address, '')), '');

  v_payload_fp := private.compute_household_payload_fingerprint(
    v_name,
    v_desc,
    v_addr,
    v_tz
  );
  v_dedup_fp := private.compute_household_dedup_fingerprint(
    v_name,
    v_desc,
    v_addr,
    v_tz
  );

  -- Serialisasi seluruh jalur pembuatan household milik user dalam transaksi ini
  PERFORM private.acquire_user_household_create_lock(v_uid);

  -- Mekanisme 1: Persistent Idempotency Key (cek exact payload fingerprint)
  IF p_idempotency_key IS NOT NULL THEN
    SELECT i.household_id, i.payload_fingerprint
    INTO v_existing
    FROM private.household_creation_idempotency i
    WHERE i.user_id = v_uid
      AND i.idempotency_key = p_idempotency_key;

    IF FOUND THEN
      IF v_existing.payload_fingerprint <> v_payload_fp THEN
        RAISE EXCEPTION 'IDEMPOTENCY_KEY_CONFLICT';
      END IF;

      -- Perbarui preferensi active_household_id hanya bila user masih anggota aktif
      IF EXISTS (
        SELECT 1
        FROM public.household_members hm
        WHERE hm.household_id = v_existing.household_id
          AND hm.user_id = v_uid
          AND hm.status = 'active'
      ) THEN
        INSERT INTO public.profile_sensitive_details (user_id, active_household_id)
        VALUES (v_uid, v_existing.household_id)
        ON CONFLICT (user_id) DO UPDATE
          SET active_household_id = EXCLUDED.active_household_id;
      END IF;

      RETURN QUERY SELECT v_existing.household_id, TRUE;
      RETURN;
    END IF;
  END IF;

  -- Mekanisme 2: Database Duplicate Suppression 60 detik (terpisah dari idempotency key)
  IF EXISTS (
    SELECT 1
    FROM public.households h
    INNER JOIN public.household_members hm
      ON hm.household_id = h.id
     AND hm.user_id = v_uid
     AND hm.status = 'active'
    WHERE h.created_by = v_uid
      AND h.created_at >= (pg_catalog.now() - INTERVAL '60 seconds')
      AND private.compute_household_dedup_fingerprint(
            h.name,
            h.description,
            h.address,
            h.timezone
          ) = v_dedup_fp
  ) THEN
    RAISE EXCEPTION 'DUPLICATE_HOUSEHOLD_REQUEST';
  END IF;

  -- Transaksi atomik: household + membership admin + idempotency + active_household_id + audit
  INSERT INTO public.households (name, description, address, timezone, created_by)
  VALUES (v_name, v_desc, v_addr, v_tz, v_uid)
  RETURNING id INTO v_hh_id;

  INSERT INTO public.household_members (household_id, user_id, role, status)
  VALUES (v_hh_id, v_uid, 'admin', 'active');

  IF p_idempotency_key IS NOT NULL THEN
    INSERT INTO private.household_creation_idempotency (
      user_id,
      idempotency_key,
      household_id,
      payload_fingerprint
    )
    VALUES (v_uid, p_idempotency_key, v_hh_id, v_payload_fp);
  END IF;

  INSERT INTO public.profile_sensitive_details (user_id, active_household_id)
  VALUES (v_uid, v_hh_id)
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
    v_hh_id,
    v_uid,
    'household.created',
    'household',
    v_hh_id,
    pg_catalog.jsonb_build_object(
      'name', v_name,
      'timezone', v_tz,
      'has_idempotency_key', (p_idempotency_key IS NOT NULL)
    )
  );

  RETURN QUERY SELECT v_hh_id, FALSE;
END;
$$;

REVOKE ALL ON FUNCTION public.create_household_with_admin(text, text, text, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_household_with_admin(text, text, text, text, uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
