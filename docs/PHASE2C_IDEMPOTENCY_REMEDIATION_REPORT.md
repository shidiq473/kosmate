# KosMate — Phase 2C Idempotency Remediation Report

**Tanggal:** 27 Desember 2026  
**Proyek Supabase:** `kosmate` (`rmczgjbaeozflinrbgrk`) — PostgreSQL `17.12.0.012`, region `ap-southeast-1`  
**Status Akhir:** **`READY FOR REVIEW`** *(Phase 2D dan Phase 2E belum dimulai)*

---

## 1. Ringkasan Eksekutif

Remediasi terarah Phase 2C telah menyelesaikan seluruh temuan **`IDEM-01` sampai `IDEM-05`** dari [`PHASE2C_TARGETED_AUDIT_REPORT.md`](./PHASE2C_TARGETED_AUDIT_REPORT.md) dengan memindahkan **seluruh sumber kebenaran** idempotency, validasi fingerprint payload, serialisasi konkurensi, dan duplicate suppression 60 detik ke PostgreSQL melalui migrasi maju non-destruktif [`00009_household_creation_idempotency.sql`](../supabase/migrations/00009_household_creation_idempotency.sql).

Migrasi **`00001`–`00008`** tetap utuh tanpa modifikasi, seluruh **`69`** baris `public.households` historis tetap aman, dan **`public.audit_logs`** tidak pernah dihapus atau dimodifikasi selama pengujian maupun pembersihan.

---

## 2. Arsitektur Database-Level (`00009_household_creation_idempotency.sql`)

1. **Migration Version:** `20261227034448` (`00009_household_creation_idempotency`), tercatat di `supabase_migrations.schema_migrations`.
2. **Transaction-Level Advisory Lock (`private.acquire_user_household_create_lock`):**
   - `pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user_id::TEXT, 202602))` — namespace `202602` terpisah dari ledger lock household (`202601`).
   - Berada dalam satu transaksi dengan pengecekan idempotency, duplicate suppression, dan `INSERT` atomik.
   - `REVOKE ALL` dari `PUBLIC`, `anon`, `authenticated`.
3. **Deterministic Length-Prefixed SHA-256 Fingerprints:**
   - Encoding: `'v1|' + encode(name) + encode(timezone) + encode(address) + encode(description)` dengan `N;` untuk `NULL` dan `S<char_length>:<value>;` (menghindari ketidaksamaan spasi `jsonb::text` vs `JSON.stringify`, dan cocok pada panjang Unicode code point `Array.from(val).length` vs `char_length()` PostgreSQL serta whitespace ASCII `[ \t\n\r\f\v]+`).
   - `private.compute_household_payload_fingerprint`: *case-preserving* untuk validasi exact payload pada `idempotency_key` (`IDEMPOTENCY_KEY_CONFLICT`).
   - `private.compute_household_dedup_fingerprint`: *case-insensitive* pada teks (`name`, `address`, `description`) + *exact* IANA `timezone` untuk duplicate suppression 60 detik (`DUPLICATE_HOUSEHOLD_REQUEST`).
   - Kesamaan byte-for-byte antara PostgreSQL `extensions.digest(..., 'sha256')` dan Node.js `crypto.createHash('sha256')` diverifikasi langsung dengan 4 vektor termasuk spasi ganda, huruf kecil, emoji `🌸`, dan newline nyata (`E'Catatan\nBaris'`).
4. **Mekanisme 1 — Persistent Idempotency Key (`private.household_creation_idempotency`):**
   - Schema `private` (tidak diekspos PostgREST), `ENABLE ROW LEVEL SECURITY` (default-deny), `REVOKE ALL` dari `PUBLIC`, `anon`, `authenticated`.
   - `PRIMARY KEY (user_id, idempotency_key)` + `UNIQUE (household_id)` + `CHECK (payload_fingerprint ~ '^[a-f0-9]{64}$')`.
   - Key tidak dihapus agar retry pasca-commit selalu mengembalikan `(existing.household_id, TRUE)`.
   - Pada replay, `profile_sensitive_details.active_household_id` hanya diperbarui bila pengguna masih berstatus `active` di household tersebut (selaras dengan trigger guard `00008`).
5. **Mekanisme 2 — Database Duplicate Suppression 60 Detik (Terpisah):**
   - Berjalan di dalam advisory lock yang sama menggunakan `pg_catalog.now() - INTERVAL '60 seconds'` (bebas *clock skew* Node.js).
   - Didukung index `public.idx_households_created_by_created_at (created_by, created_at DESC)`.
   - Menolak request berbeda key dengan detail duplikat dalam 60 detik memakai `DUPLICATE_HOUSEHOLD_REQUEST`.
6. **Upgrade RPC #1 `public.create_household_with_admin`:**
   - Signature 4-argumen lama di-`DROP` agar bebas overload ambiguity PostgREST (`42725`).
   - Signature tunggal 5-argumen: `(p_name TEXT, p_description TEXT DEFAULT NULL, p_address TEXT DEFAULT NULL, p_timezone TEXT DEFAULT 'Asia/Jakarta', p_idempotency_key UUID DEFAULT NULL) RETURNS TABLE(household_id UUID, replayed BOOLEAN)`.
   - `SECURITY DEFINER`, `SET search_path = ''`, seluruh referensi *schema-qualified*.
   - `REVOKE ALL` dari `PUBLIC, anon, authenticated`; `GRANT EXECUTE` hanya kepada `authenticated`.
   - Sinkronisasi `profile_sensitive_details.active_household_id` dipindahkan ke dalam transaksi atomik RPC (setelah `INSERT household_members` aktif).

### Strategi Rollback (Dokumentasi — Tidak Dieksekusi)

Bila suatu saat diperlukan rollback:
1. Restore signature 4-argumen `public.create_household_with_admin(text, text, text, text)` dari `00005` dan cabut `EXECUTE` dari `PUBLIC, anon`.
2. `DROP FUNCTION IF EXISTS public.create_household_with_admin(text, text, text, text, uuid);`
3. `DROP INDEX IF EXISTS public.idx_households_created_by_created_at;`
4. `DROP TABLE IF EXISTS private.household_creation_idempotency;`
5. Drop keempat fungsi helper baru di schema `private`.

---

## 3. Perubahan Layer Aplikasi & Client

- [`src/types/database.types.ts`](../src/types/database.types.ts): Diperbarui dari output `generate_typescript_types` (`p_idempotency_key?: string`, `replayed: boolean`).
- [`src/lib/supabase/rpc.ts`](../src/lib/supabase/rpc.ts): `rpcCreateHouseholdWithAdmin` meneruskan `p_idempotency_key` dan mengembalikan `{ householdId, replayed }`.
- [`src/features/households/schemas.ts`](../src/features/households/schemas.ts): Menambahkan `canonicalizeHouseholdPayload`, `serializeCanonicalHouseholdPayload` (*browser-safe*), dan `createHouseholdActionSchema` (mewajibkan UUID `idempotencyKey`).
- [`src/features/households/errors.ts`](../src/features/households/errors.ts): Menambahkan `errorCode` (`IDEMPOTENCY_KEY_CONFLICT` | `DUPLICATE_HOUSEHOLD_REQUEST`) dan pemetaan pesan Bahasa Indonesia yang aman tanpa membocorkan detail SQL.
- [`src/features/households/idempotency.ts`](../src/features/households/idempotency.ts): Menghapus `classifyExistingOwnedHouseholdDuplicate`; menambahkan `computeHouseholdPayloadFingerprint` dan `lookupCachedHouseholdCreation` berbasis kesamaan fingerprint (optimasi lokal saja, bukan sumber kebenaran).
- [`src/features/households/service.ts`](../src/features/households/service.ts): Menghapus query `SELECT` TOCTOU pra-RPC dan `UPDATE active_household_id` pasca-RPC; memetakan `replayed` dan `errorCode` langsung dari database.
- [`src/features/households/actions.ts`](../src/features/households/actions.ts): Memvalidasi `FormData` dengan `createHouseholdActionSchema`.
- [`src/features/households/components/create-household-form.tsx`](../src/features/households/components/create-household-form.tsx): Mempertahankan `idempotencyKey` yang sama selama payload kanonikal tidak berubah (aman untuk retry timeout/jaringan) dan otomatis merotasi ke `crypto.randomUUID()` baru saat pengguna mengubah payload pasca-submit atau menerima `IDEMPOTENCY_KEY_CONFLICT`.

---

## 4. Verifikasi Database Live & Supabase Advisors

- **Katalog Live (`rmczgjbaeozflinrbgrk`):**
  - `households_count`: `69` (utuh).
  - `fn_count`: `1` (signature tunggal 5-argumen).
  - `anon_exec`: `false`, `auth_exec`: `true`.
  - `idem_rls`: `true`, `anon_idem_sel`: `false`, `auth_idem_sel`: `false`.
  - `anon_lock_exec`: `false`, `auth_lock_exec`: `false`, `auth_fp_exec`: `false`, `auth_dedup_fp_exec`: `false`.
  - Constraints lengkap: PK, UNIQUE `household_id`, FK `user_id`, FK `household_id`, CHECK `payload_fingerprint` 64 hex.
  - Index `idx_households_created_by_created_at`: aktif.
- **Security Advisor:**
  - `rls_enabled_no_policy` (`INFO`): `private.household_creation_idempotency` (disengaja — default-deny tanpa policy).
  - `authenticated_security_definer_function_executable` (`WARN`): 14 RPC yang memang dirancang untuk dipanggil `authenticated` (termasuk `create_household_with_admin` 5-argumen).
  - `auth_leaked_password_protection` (`WARN`): pengaturan Dashboard Auth yang sudah ada sebelumnya (lihat [`SECURITY_REVIEW.md`](./SECURITY_REVIEW.md)).
- **Performance Advisor:**
  - `unused_index` (`INFO`): termasuk `idx_households_created_by_created_at` (wajar untuk index baru sebelum trafik produksi).

---

## 5. Bukti Pengujian & Gerbang Verifikasi

| Pemeriksaan | Hasil |
| --- | --- |
| `npm.cmd run typecheck` | **Lulus** (Exit `0`) |
| `npm.cmd test` (unit) | **Lulus** — **14 file / 97 test** (mencakup vektor SHA-256 SQL vs TS termasuk emoji & newline, `createHouseholdActionSchema`, conflict cache, dan error mapping) |
| `npm.cmd run test:integration` (live Supabase) | **Lulus** — **4 file / 32 test** (17 Phase 1/1.1 + 3 Phase 2A + 4 Phase 2B + **8 Phase 2C**) |
| `npm.cmd run lint` | **Lulus** (Exit `0`, 0 error, 0 warning) |
| `npm.cmd run build` | **Lulus** (`Next.js 15.5.31`, `/onboarding` `27.9 kB`, `/h/[householdId]` `142 B`, Middleware `121 kB`) |
| Secret scan `.next/static` | **`SECRET_SCAN_CLEAN`** (termasuk pemindaian nama tabel/fungsi `private.*`) |
| HTTP Probe — Guest `/onboarding` & `/h/[id]` | **`307`** -> `/login?next=...`, `Cache-Control: private, no-cache, no-store` |
| HTTP Probe — Auth `/onboarding?mode=create` | **`200 OK`**, `hasHiddenIdemKey: true`, `hasServiceRoleLeak: false` |
| HTTP Probe — Auth `/onboarding` (sudah punya kos) | **`200`** (streamed `NEXT_REDIRECT`, `hasHiddenIdemKey: false`, `hasServiceRoleLeak: false`) |
| HTTP Probe — Auth `/h/[ownId]` | **`200 OK`**, `hasAdminBadge: true`, `hasServiceRoleLeak: false` |
| HTTP Probe — Auth `/h/[foreignId]` | **`200`** (streamed `NEXT_REDIRECT`, `leaksForeignName: false`, `hasAdminBadge: false`, `hasServiceRoleLeak: false`) |

### Bukti Pengujian Konkurensi Lintas-Proses Nyata (2 OS Node.js Child Process)

Menggunakan worker terpisah [`tests/integration/helpers/create-household-worker.mjs`](../tests/integration/helpers/create-household-worker.mjs) yang di-spawn via `child_process.spawn(process.execPath, ...)` (dua PID berbeda, memori & client terpisah, disinkronkan barrier `startAtEpochMs`):
- **Skenario 4 (`key` sama, 2 proses OS paralel):** kedua proses `ok: true`, PID berbeda, `householdId` identik, tepat `[false, true]` untuk `replayed`, tepat **1** baris `public.households` (`2836ms`, **PASS**).
- **Skenario 5 (`key` berbeda, payload duplikat case-insensitive, 2 proses OS paralel):** PID berbeda, tepat **1** sukses (`replayed: false`), tepat **1** gagal `DUPLICATE_HOUSEHOLD_REQUEST`; panggilan direct RPC tanpa key juga ditolak; payload berbeda (`timezone`/`address`/`description`) langsung berhasil (`3853ms`, **PASS**).
- **Skenario 2 (retry pasca-commit tanpa cache):** setelah `resetHouseholdIdempotencyStateForTests()`, retry mengembalikan `householdId` semula dengan `replayed: true`; tepat **1** `households`, **1** `household_members` (`admin`/`active`), **1** `audit_logs` (`1096ms`, **PASS**).
- **Skenario 3 (mismatch payload):** `name`, `timezone`, `address`, dan `description` yang berbeda dengan key sama seluruhnya ditolak `IDEMPOTENCY_KEY_CONFLICT` (`1096ms`, **PASS**).
- **Skenario 6 (2 user berbeda, UUID key identik):** `Ani` dan `Eka` sama-sama sukses (`replayed: false`) dengan `householdId` berbeda (`PASS`).
- **Skenario 7 (atomisitas rollback):** input `address` 305 karakter dengan `atomicKey` gagal `23514`, meninggalkan **0** household parsial; reuse `atomicKey` dengan payload valid kemudian berhasil sebagai `replayed: false` (`527ms`, **PASS**).

---

## 6. Risiko yang Tersisa

1. **Streamed `NEXT_REDIRECT` (`REDIR-01`, Rendah):** Boundary `loading.tsx` menyebabkan `redirect()` mengirim status HTTP `200` dengan payload streaming `NEXT_REDIRECT` (terverifikasi aman tanpa kebocoran data).
2. **`auth_leaked_password_protection` (Dashboard Auth):** Memerlukan pengaktifan di Dashboard Supabase Auth sesuai kebijakan paket.
3. **Catatan Data Uji Staging:** Data sintetis pengujian idempotency tetap berada di staging `rmczgjbaeozflinrbgrk` karena `public.audit_logs` bersifat *immutable* (`trg_audit_logs_immutable`) dan tidak dimodifikasi/dihapus.

---

## 7. Keputusan Status Akhir

**Status: `READY FOR REVIEW`**

Seluruh temuan `IDEM-01..05` telah diselesaikan di level PostgreSQL, diverifikasi terhadap dua proses OS terpisah dan Supabase staging live, serta tidak ditemukan regresi pada Phase 1, Phase 1.1, Phase 2A, maupun Phase 2B. **Pengerjaan berhenti di sini sesuai batasan ruang lingkup — Phase 2D dan Phase 2E belum dimulai.**
