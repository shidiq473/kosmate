-- ===========================================================================
-- Migration: 00011_phase3_expense_idempotency.sql
-- STATUS: DRAFT FOR REVIEW ONLY — DO NOT APPLY BEFORE EXPLICIT APPROVAL
-- ===========================================================================
-- KosMate v1.2 (Phase 3A Pre-Implementation — DB-GAP-01):
-- Cross-instance database-level idempotency untuk public.create_expense_with_shares.
--
-- Ringkasan Keputusan Desain:
--   1. Scope key unik: (household_id, user_id, idempotency_key) pada tabel privat
--      private.expense_creation_idempotency (RLS aktif, default-deny, nol policy,
--      REVOKE ALL dari PUBLIC, anon, authenticated).
--      - User berbeda atau household berbeda boleh memakai UUID idempotency_key yang
--        sama secara independen tanpa kebocoran data lintas-user maupun lintas-kos.
--      - Key tidak pernah dihapus agar retry pasca-commit selalu mengembalikan baris
--        expense semula (replayed = TRUE) tanpa menduplikasi versi maupun audit_logs.
--   2. TANPA heuristic duplicate suppression 60 detik:
--      - Berbeda dari pembuatan household (00009), dua pengeluaran sah dengan judul,
--        nominal, tanggal, dan split identik pada hari yang sama (mis. beli 2 galon
--        terpisah di hari yang sama) dengan idempotency_key berbeda WAJIB tetap
--        berhasil sebagai 2 transaksi terpisah.
--   3. Concurrency & Deadlock Freedom:
--      - Memakai SATU advisory lock household yang sudah ada:
--        private.acquire_household_ledger_lock(p_household_id) (namespace 202601).
--      - Selaras penuh dengan record_settlement, confirm_settlement, amend_expense,
--        void_expense, dan deactivate_or_leave_member; nol risiko deadlock multi-lock.
--      - Keanggotaan aktif diverifikasi sebelum DAN sesudah advisory lock.
--   4. Payload Fingerprint Deterministik & IMMUTABLE (prefix-free SHA-256):
--      - Dihitung 100% di server/database dari seluruh field semantik termasuk koleksi
--        p_shares JSONB (tahan terhadap variasi urutan array, urutan key JSON,
--        "100000" vs 100000, serta percentage_bps omitted vs null).
--      - Seluruh fungsi internal di dalam helper fingerprint terverifikasi
--        provolatile = 'i' (IMMUTABLE) pada PostgreSQL 17.12:
--        memakai date_part + lpad (BUKAN to_char) dan extensions.digest(text, text)
--        (BUKAN convert_to yang berstatus STABLE 's').
--      - Tidak melempar 22P02/22003 meskipun input p_shares JSONB rusak/malformed.
--   5. Kompatibilitas Mundur Signature RPC:
--      - Signature lama 9-argumen di-DROP agar bebas overload ambiguity 42725 pada
--        PostgREST, diganti signature tunggal 10-argumen dengan
--        p_idempotency_key UUID DEFAULT NULL dan return column tambahan
--        replayed BOOLEAN.
--      - Seluruh pemanggil lama 9-argumen (termasuk 25 pemanggilan pada test suite
--        Phase 1 & Phase 2B) tetap valid via named/default argument.
--
-- Prosedur Rollback (dokumentasi — jangan dieksekusi sebelum disetujui):
--   1. Restore definisi 9-argumen public.create_expense_with_shares dari
--      supabase/migrations/00006_financial_ledger_rpcs.sql + REVOKE/GRANT minimal.
--   2. DROP FUNCTION IF EXISTS public.create_expense_with_shares(
--        uuid, text, public.expense_category, bigint, uuid,
--        public.split_method_type, date, text, jsonb, uuid
--      );
--   3. DROP TABLE IF EXISTS private.expense_creation_idempotency;
--   4. DROP FUNCTION IF EXISTS private.compute_expense_payload_fingerprint(
--        uuid, text, public.expense_category, bigint, uuid,
--        public.split_method_type, date, text, jsonb
--      );
--   5. DROP FUNCTION IF EXISTS private.canonicalize_expense_shares_fp(jsonb);
--   6. DROP FUNCTION IF EXISTS private.encode_expense_fp_text(text);
--   7. NOTIFY pgrst, 'reload schema';
--
-- CATATAN: Migrasi ini bersifat maju (non-destructive) dan TIDAK mengubah
-- migrasi 00001-00010 maupun data historis yang sudah ada.
-- ===========================================================================

-- ===========================================================================
-- 1. Helper Encoding & SHA-256 Payload Fingerprint (IMMUTABLE, schema private)
-- ===========================================================================

CREATE OR REPLACE FUNCTION private.encode_expense_fp_text(
  p_val TEXT
)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = ''
AS $$
  SELECT CASE
    WHEN p_val IS NULL THEN 'N;'
    ELSE 'S' || pg_catalog.char_length(p_val)::TEXT || ':' || p_val || ';'
  END;
$$;

REVOKE ALL ON FUNCTION private.encode_expense_fp_text(text) FROM PUBLIC, anon, authenticated;

-- Kanonikalisasi p_shares JSONB secara aman tanpa error cast (22P02/22003).
-- Menghasilkan representasi prefix-free terurut deterministik berdasarkan
-- lowercase UUID COLLATE "C" ASC, diikuti token elemen COLLATE "C" ASC.
CREATE OR REPLACE FUNCTION private.canonicalize_expense_shares_fp(
  p_shares JSONB
)
RETURNS TEXT
LANGUAGE plpgsql
IMMUTABLE
PARALLEL SAFE
SET search_path = ''
AS $$
DECLARE
  v_type TEXT;
  v_len INTEGER;
  v_body TEXT;
BEGIN
  IF p_shares IS NULL THEN
    RETURN 'J_NULL;';
  END IF;

  v_type := pg_catalog.jsonb_typeof(p_shares);
  IF v_type <> 'array' THEN
    RETURN 'J_' || v_type || ':' || private.encode_expense_fp_text(p_shares::TEXT);
  END IF;

  v_len := pg_catalog.jsonb_array_length(p_shares);
  IF v_len = 0 THEN
    RETURN 'A0:[];';
  END IF;

  WITH elems AS (
    SELECT elem
    FROM pg_catalog.jsonb_array_elements(p_shares) AS elem
  ),
  tokens AS (
    SELECT
      CASE
        WHEN pg_catalog.jsonb_typeof(e.elem) = 'object'
             AND (e.elem ? 'user_id')
             AND pg_catalog.jsonb_typeof(e.elem -> 'user_id') = 'string'
             AND pg_catalog.lower(pg_catalog.btrim(e.elem ->> 'user_id', E' \t\n\r\f\v'))
                 ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        THEN pg_catalog.lower(pg_catalog.btrim(e.elem ->> 'user_id', E' \t\n\r\f\v'))
        ELSE '~NON_OBJ'
      END AS sort_uid,
      CASE
        WHEN pg_catalog.jsonb_typeof(e.elem) <> 'object' THEN
          'E_' || pg_catalog.jsonb_typeof(e.elem) || ':' || private.encode_expense_fp_text(e.elem::TEXT)
        ELSE
          '{'
          -- Field 1: user_id (lowercase UUID kanonikal)
          || CASE
               WHEN NOT (e.elem ? 'user_id') THEN 'U_MISSING;'
               WHEN pg_catalog.jsonb_typeof(e.elem -> 'user_id') = 'string'
                    AND pg_catalog.lower(pg_catalog.btrim(e.elem ->> 'user_id', E' \t\n\r\f\v'))
                        ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
               THEN 'U' || pg_catalog.lower(pg_catalog.btrim(e.elem ->> 'user_id', E' \t\n\r\f\v')) || ';'
               ELSE 'U_ERR:' || pg_catalog.jsonb_typeof(e.elem -> 'user_id')
                    || ':' || private.encode_expense_fp_text((e.elem -> 'user_id')::TEXT)
             END
          -- Field 2: share_amount ("100000" dan 100000 dinormalisasi identik tanpa cast BIGINT)
          || CASE
               WHEN NOT (e.elem ? 'share_amount') THEN 'A_MISSING;'
               WHEN pg_catalog.jsonb_typeof(e.elem -> 'share_amount') IN ('string', 'number')
                    AND (e.elem ->> 'share_amount') ~ '^[0-9]+$'
               THEN 'I' || COALESCE(NULLIF(pg_catalog.ltrim(e.elem ->> 'share_amount', '0'), ''), '0') || ';'
               ELSE 'A_ERR:' || pg_catalog.jsonb_typeof(e.elem -> 'share_amount')
                    || ':' || private.encode_expense_fp_text((e.elem -> 'share_amount')::TEXT)
             END
          -- Field 3: percentage_bps (omitted dan null identik sebagai 'N;')
          || CASE
               WHEN NOT (e.elem ? 'percentage_bps')
                    OR pg_catalog.jsonb_typeof(e.elem -> 'percentage_bps') = 'null'
               THEN 'N;'
               WHEN pg_catalog.jsonb_typeof(e.elem -> 'percentage_bps') IN ('string', 'number')
                    AND (e.elem ->> 'percentage_bps') ~ '^[0-9]+$'
               THEN 'I' || COALESCE(NULLIF(pg_catalog.ltrim(e.elem ->> 'percentage_bps', '0'), ''), '0') || ';'
               ELSE 'B_ERR:' || pg_catalog.jsonb_typeof(e.elem -> 'percentage_bps')
                    || ':' || private.encode_expense_fp_text((e.elem -> 'percentage_bps')::TEXT)
             END
          || '}'
      END AS item_token
    FROM elems e
  )
  SELECT pg_catalog.string_agg(
    t.item_token,
    '' ORDER BY t.sort_uid COLLATE "C" ASC, t.item_token COLLATE "C" ASC
  )
  INTO v_body
  FROM tokens t;

  RETURN 'A' || v_len::TEXT || ':[' || COALESCE(v_body, '') || '];';
END;
$$;

REVOKE ALL ON FUNCTION private.canonicalize_expense_shares_fp(jsonb) FROM PUBLIC, anon, authenticated;

-- Fingerprint SHA-256 hex lowercase untuk seluruh payload semantik create_expense_with_shares.
-- Seluruh fungsi pembentuk string terverifikasi IMMUTABLE ('i') pada PostgreSQL 17.12:
--   - date_part(text, date) + lpad(...) : IMMUTABLE (bebas DateStyle / TimeZone)
--   - extensions.digest(text, text)     : IMMUTABLE (menghindari convert_to STABLE)
--   - encode(bytea, text)               : IMMUTABLE
CREATE OR REPLACE FUNCTION private.compute_expense_payload_fingerprint(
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
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = ''
AS $$
  SELECT pg_catalog.encode(
    extensions.digest(
      'expense:v1|'
      || private.encode_expense_fp_text(p_household_id::TEXT)
      || private.encode_expense_fp_text(
           pg_catalog.btrim(COALESCE(p_title, ''), E' \t\n\r\f\v')
         )
      || private.encode_expense_fp_text(p_category::TEXT)
      || CASE
           WHEN p_amount IS NULL THEN 'N;'
           ELSE 'I' || p_amount::TEXT || ';'
         END
      || private.encode_expense_fp_text(p_paid_by::TEXT)
      || private.encode_expense_fp_text(p_split_method::TEXT)
      || CASE
           WHEN p_expense_date IS NULL THEN 'N;'
           ELSE 'D'
             || pg_catalog.lpad(pg_catalog.date_part('year', p_expense_date)::INTEGER::TEXT, 4, '0')
             || '-'
             || pg_catalog.lpad(pg_catalog.date_part('month', p_expense_date)::INTEGER::TEXT, 2, '0')
             || '-'
             || pg_catalog.lpad(pg_catalog.date_part('day', p_expense_date)::INTEGER::TEXT, 2, '0')
             || ';'
         END
      || private.encode_expense_fp_text(
           NULLIF(
             pg_catalog.btrim(
               pg_catalog.regexp_replace(COALESCE(p_notes, ''), E'\r\n?', E'\n', 'g'),
               E' \t\n\r\f\v'
             ),
             ''
           )
         )
      || private.canonicalize_expense_shares_fp(p_shares),
      'sha256'::TEXT
    ),
    'hex'
  );
$$;

REVOKE ALL ON FUNCTION private.compute_expense_payload_fingerprint(
  uuid,
  text,
  public.expense_category,
  bigint,
  uuid,
  public.split_method_type,
  date,
  text,
  jsonb
) FROM PUBLIC, anon, authenticated;

-- ===========================================================================
-- 2. Tabel Persisten Idempotency pada Schema private (default-deny RLS)
-- ===========================================================================

-- IF NOT EXISTS sengaja dihapus agar tabel atau constraint lama yang tidak sesuai
-- langsung gagal cepat (42P07) alih-alih tersembunyi diam-diam.
CREATE TABLE private.expense_creation_idempotency (
  household_id UUID NOT NULL REFERENCES public.households(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  idempotency_key UUID NOT NULL,
  expense_id UUID NOT NULL,
  payload_fingerprint TEXT NOT NULL CHECK (payload_fingerprint ~ '^[a-f0-9]{64}$'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  CONSTRAINT expense_creation_idempotency_pkey
    PRIMARY KEY (household_id, user_id, idempotency_key),
  CONSTRAINT expense_creation_idempotency_expense_unique
    UNIQUE (expense_id),
  CONSTRAINT expense_creation_idempotency_expense_hh_fk
    FOREIGN KEY (expense_id, household_id)
    REFERENCES public.expenses(id, household_id) ON DELETE RESTRICT,
  CONSTRAINT expense_creation_idempotency_member_fk
    FOREIGN KEY (household_id, user_id)
    REFERENCES public.household_members(household_id, user_id) ON DELETE RESTRICT
);

-- Covering index untuk seluruh FK non-leading agar Advisor unindexed_foreign_keys = 0.
-- IF NOT EXISTS sengaja dihapus agar benturan nama/definisi index gagal cepat (42P07).
CREATE INDEX idx_expense_creation_idem_user_id
  ON private.expense_creation_idempotency (user_id);

CREATE INDEX idx_expense_creation_idem_expense_hh
  ON private.expense_creation_idempotency (expense_id, household_id);

ALTER TABLE private.expense_creation_idempotency ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE private.expense_creation_idempotency FROM PUBLIC, anon, authenticated;

-- ===========================================================================
-- 3. Upgrade RPC #7: public.create_expense_with_shares (10 argumen)
--    Drop signature lama 9-argumen agar bebas overload ambiguity PostgREST.
-- ===========================================================================

-- IF EXISTS sengaja dihapus pada migrasi maju agar drift signature 9-argumen dari
-- 00006 langsung gagal cepat alih-alih meninggalkan overload ambigu (42725).
DROP FUNCTION public.create_expense_with_shares(
  uuid,
  text,
  public.expense_category,
  bigint,
  uuid,
  public.split_method_type,
  date,
  text,
  jsonb
);

CREATE OR REPLACE FUNCTION public.create_expense_with_shares(
  p_household_id UUID,
  p_title TEXT,
  p_category public.expense_category,
  p_amount BIGINT,
  p_paid_by UUID,
  p_split_method public.split_method_type,
  p_expense_date DATE,
  p_notes TEXT,
  p_shares JSONB,
  p_idempotency_key UUID DEFAULT NULL
)
RETURNS TABLE(expense_id UUID, version INTEGER, replayed BOOLEAN)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_max BIGINT := private.max_transaction_amount_idr();
  v_title TEXT;
  v_notes TEXT;
  v_today DATE;
  v_payload_fp TEXT;
  v_existing RECORD;
  v_existing_version INTEGER;
  v_expense_id UUID := pg_catalog.gen_random_uuid();
BEGIN
  -- Langkah 1: Verifikasi autentikasi
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED';
  END IF;

  -- Langkah 2: Verifikasi keanggotaan aktif SEBELUM mengambil advisory lock
  -- (mencegah pengguna lintas-kos/non-member menahan lock household orang lain).
  IF p_household_id IS NULL OR NOT private.is_household_member(p_household_id) THEN
    RAISE EXCEPTION 'FORBIDDEN_NOT_MEMBER';
  END IF;

  -- Langkah 3: Akuisisi satu-satunya ledger advisory lock household (namespace 202601)
  PERFORM private.acquire_household_ledger_lock(p_household_id);

  -- Langkah 4: Verifikasi ulang keanggotaan aktif SETELAH lock diperoleh (anti-TOCTOU
  -- bila anggota dinonaktifkan tepat di sela langkah 2 dan 3).
  IF NOT EXISTS (
    SELECT 1
    FROM public.household_members hm
    WHERE hm.household_id = p_household_id
      AND hm.user_id = v_uid
      AND hm.status = 'active'
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN_NOT_MEMBER';
  END IF;

  -- Langkah 5: Normalisasi teks kanonikal (ASCII trim untuk title; CRLF->LF + trim untuk notes)
  v_title := pg_catalog.btrim(COALESCE(p_title, ''), E' \t\n\r\f\v');
  v_notes := NULLIF(
    pg_catalog.btrim(
      pg_catalog.regexp_replace(COALESCE(p_notes, ''), E'\r\n?', E'\n', 'g'),
      E' \t\n\r\f\v'
    ),
    ''
  );

  -- Langkah 6: Pemeriksaan Persistent Idempotency Key (SEBELUM mutasi & validasi tanggal
  -- agar retry keesokan harinya tetap dapat di-replay secara aman bila payload identik).
  IF p_idempotency_key IS NOT NULL THEN
    v_payload_fp := private.compute_expense_payload_fingerprint(
      p_household_id,
      v_title,
      p_category,
      p_amount,
      p_paid_by,
      p_split_method,
      p_expense_date,
      v_notes,
      p_shares
    );

    SELECT i.expense_id, i.payload_fingerprint
    INTO v_existing
    FROM private.expense_creation_idempotency i
    WHERE i.household_id = p_household_id
      AND i.user_id = v_uid
      AND i.idempotency_key = p_idempotency_key;

    IF FOUND THEN
      IF v_existing.payload_fingerprint <> v_payload_fp THEN
        RAISE EXCEPTION 'IDEMPOTENCY_KEY_CONFLICT';
      END IF;

      SELECT e.version
      INTO v_existing_version
      FROM public.expenses e
      WHERE e.id = v_existing.expense_id
        AND e.household_id = p_household_id;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'EXPENSE_NOT_FOUND';
      END IF;

      RETURN QUERY SELECT v_existing.expense_id, v_existing_version, TRUE;
      RETURN;
    END IF;
  END IF;

  -- Langkah 7: Validasi domain lengkap (judul, kategori, metode split, nominal BIGINT,
  -- panjang catatan, tanggal akuntansi timezone household, dan pembayar aktif).
  IF pg_catalog.char_length(v_title) < 2 OR pg_catalog.char_length(v_title) > 150 THEN
    RAISE EXCEPTION 'INVALID_EXPENSE_TITLE';
  END IF;

  IF p_category IS NULL THEN
    RAISE EXCEPTION 'INVALID_EXPENSE_CATEGORY' USING ERRCODE = '23502';
  END IF;

  IF p_split_method IS NULL THEN
    RAISE EXCEPTION 'INVALID_SPLIT_METHOD' USING ERRCODE = '23502';
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 OR p_amount > v_max THEN
    RAISE EXCEPTION 'AMOUNT_OUT_OF_RANGE';
  END IF;

  IF v_notes IS NOT NULL AND pg_catalog.char_length(v_notes) > 1000 THEN
    RAISE EXCEPTION 'EXPENSE_NOTES_TOO_LONG' USING ERRCODE = '23514';
  END IF;

  v_today := private.today_in_household_tz(p_household_id);
  IF p_expense_date IS NULL OR p_expense_date > (v_today + 1) THEN
    RAISE EXCEPTION 'ACCOUNTING_DATE_TOO_FAR_IN_FUTURE';
  END IF;

  IF p_paid_by IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.household_members hm
    WHERE hm.household_id = p_household_id
      AND hm.user_id = p_paid_by
      AND hm.status = 'active'
  ) THEN
    RAISE EXCEPTION 'INVALID_PAID_BY_MEMBER';
  END IF;

  -- Langkah 8: Penulisan atomik (expenses + expense_shares + Conditional Blocking
  -- + idempotency record + audit log). Kegagalan di mana pun me-rollback seluruhnya.
  INSERT INTO public.expenses (
    id, household_id, title, category, amount, paid_by, split_method,
    expense_date, notes, status, version, root_expense_id, created_by
  )
  VALUES (
    v_expense_id, p_household_id, v_title, p_category, p_amount, p_paid_by, p_split_method,
    p_expense_date, v_notes, 'active', 1, v_expense_id, v_uid
  );

  PERFORM private.insert_validated_expense_shares(
    v_expense_id, p_household_id, p_amount, p_split_method, p_shares
  );

  -- Decision B: Conditional Blocking (atomic rollback bila melanggar reservasi pending)
  PERFORM private.assert_no_pending_settlement_conflict(p_household_id);

  IF p_idempotency_key IS NOT NULL THEN
    INSERT INTO private.expense_creation_idempotency (
      household_id,
      user_id,
      idempotency_key,
      expense_id,
      payload_fingerprint
    )
    VALUES (
      p_household_id,
      v_uid,
      p_idempotency_key,
      v_expense_id,
      v_payload_fp
    );
  END IF;

  INSERT INTO public.audit_logs (
    household_id,
    actor_id,
    action,
    entity_type,
    entity_id,
    after_state
  )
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
      'version', 1,
      'has_idempotency_key', (p_idempotency_key IS NOT NULL)
    )
  );

  RETURN QUERY SELECT v_expense_id, 1, FALSE;
END;
$$;

REVOKE ALL ON FUNCTION public.create_expense_with_shares(
  uuid,
  text,
  public.expense_category,
  bigint,
  uuid,
  public.split_method_type,
  date,
  text,
  jsonb,
  uuid
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.create_expense_with_shares(
  uuid,
  text,
  public.expense_category,
  bigint,
  uuid,
  public.split_method_type,
  date,
  text,
  jsonb,
  uuid
) TO authenticated;

NOTIFY pgrst, 'reload schema';
