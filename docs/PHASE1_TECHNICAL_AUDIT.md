# KosMate — Phase 1 Technical Audit (Pre-Phase 2 Review)

**Tanggal Audit:** 26 Desember 2026 (Diperbarui pasca **Phase 1.1 Hardening**)  
**Target Proyek Supabase:** `kosmate` (`rmczgjbaeozflinrbgrk`) — PostgreSQL `17.12.0.012`, region `ap-southeast-1`  
**Cakupan:** 7 migrasi SQL (`00001`–`00007`), seluruh 14 RPC, 11 tabel & 1 view, RLS policies, mekanisme *financial ledger* & *advisory lock*, *generated database types* + wrapper RPC ketat, helper Supabase SSR, *integration test suite* (`17/17`), serta `package.json` / `package-lock.json`.  
**Status Gate Saat Ini:** **`READY FOR PHASE 2`** *(menunggu persetujuan eksplisit pengguna)*

---

## Metode Pembuktian

Audit dilakukan dengan mencocokkan file lokal baris demi baris terhadap katalog sistem PostgreSQL *live* (`pg_proc`, `pg_policies`, `pg_class.relacl`, `pg_constraint`, `pg_trigger`, `pg_indexes`, `pg_default_acl`, `pg_db_role_setting`, `pg_extension`, `information_schema.views`, dan `supabase_migrations.schema_migrations`), memeriksa `src/types/database.types.ts`, `src/lib/supabase/*.ts`, `tests/integration/phase1-rls-and-rpc.integration.test.ts`, serta `package.json` dan `package-lock.json`.

> **Batasan & Prinsip Kejujuran:** Seluruh klaim keamanan dibatasi pada apa yang benar-benar dapat dibuktikan dari kode dan katalog *live*. Jalur yang belum pernah dieksekusi saat *runtime* ditandai secara eksplisit sebagai **`NOT VERIFIED`**. RLS saja tidak menjamin keamanan 100%; risiko residual tingkat arsitektur tetap mengacu pada [`docs/SECURITY_REVIEW.md`](./SECURITY_REVIEW.md).

---

## 1. Temuan yang Sudah Benar & Dapat Dibuktikan (*Verified Correct Findings*)

### 1.1 Urutan Linear 6 Migrasi, Isolasi Schema & Ekstensi (`00001`)
- [`00001_schemas_enums_and_config.sql`](../supabase/migrations/00001_schemas_enums_and_config.sql) baris `4–43`:
  - Ekstensi `pgcrypto` terpasang di schema `extensions` (dibuktikan melalui `pg_extension`, bukan `public`).
  - Schema `private` terbuat dan dikecualikan dari PostgREST Data API ([`supabase/config.toml`](../supabase/config.toml) baris `8`: `schemas = ["public"]`). Pengujian HTTP `SEC-15` membuktikan pemanggilan `/rest/v1/rpc/is_household_member` dan `/rest/v1/rpc/max_transaction_amount_idr` mengembalikan `404`/`403`.
  - Fungsi konfigurasi tunggal `private.max_transaction_amount_idr()` mengembalikan `50000000::BIGINT` (`IMMUTABLE`, `PARALLEL SAFE`, `SET search_path = ''`).
  - Seluruh 12 `ENUM` di schema `public` selaras dengan spesifikasi v1.2.

### 1.2 Struktur 11 Tabel, Composite `household_id` FK & `CHECK` Constraints (`00002`)
- [`00002_core_tables_and_constraints.sql`](../supabase/migrations/00002_core_tables_and_constraints.sql) baris `5–244`:
  - Ke-11 tabel dibuat dalam urutan linear bebas siklus `ALTER TABLE`.
  - Tabel `public.profiles` (baris `5–10`) bebas PII dan tidak memuat `avatar_url`.
  - Seluruh composite foreign key penjamin isolasi `household_id` aktif di `pg_constraint`:
    - `expenses_paid_by_member_fk`, `expenses_root_household_fk`, `expenses_amends_household_fk`, `expenses_superseded_household_fk`
    - `expense_shares_expense_household_fk`, `expense_shares_member_fk`
    - `settlements_reversal_household_fk`, `settlements_payer_member_fk`, `settlements_payee_member_fk`
    - `chore_assignments_chore_household_fk`, `chore_assignments_member_fk`
  - Terbukti pada uji rollback SQL `SEC-17` bahwa penyisipan `expense_shares` dan `settlements` (`reversal`) lintas-household ditolak oleh PostgreSQL dengan SQLSTATE `23503`.
  - `chore_assignments_unique_cycle UNIQUE (chore_id, scheduled_date)` (baris `225`) dan `settlements.idempotency_key UUID NOT NULL UNIQUE` (baris `149`) aktif.
  - Seluruh `CHECK` nominal transaksi mengacu pada `private.max_transaction_amount_idr()` (baris `82, 124, 144`).

### 1.3 Indexes (63 Index), Trigger Immutability & Hardening `search_path` (`00003`)
- [`00003_indexes_and_triggers.sql`](../supabase/migrations/00003_indexes_and_triggers.sql) baris `5–58`:
  - Terdapat **63 index** di schema `public` (mencakup PK, UNIQUE, partial indexes untuk query `pending`/`active`, dan B-tree covering index untuk FK; advisor `unindexed_foreign_keys` = `0`).
- Baris `179–267`:
  - Ke-4 trigger immutability (`trg_expenses_immutable`, `trg_expense_shares_immutable`, `trg_settlements_immutable`, `trg_audit_logs_immutable`) aktif di `pg_trigger` dengan `tgenabled = 'O'`. Terbukti memblokir `DELETE` permanen bahkan dari koneksi `postgres` (`IMMUTABLE_LEDGER`).
- Seluruh **25 fungsi** di schema `public` (14 RPC + `handle_updated_at`) dan `private` (10 fungsi) terbukti pada `pg_proc.proconfig` memiliki `search_path=""`.
- Seluruh 25 fungsi memiliki `public_exec = false` dan `anon_exec = false` pada katalog `pg_proc` (`has_function_privilege`).

### 1.4 Isolasi RLS `TO authenticated` & Tabel Finansial Read-Only (`00004` & `00005`)
- [`00004_rls_and_privileges.sql`](../supabase/migrations/00004_rls_and_privileges.sql) baris `41–189`:
  - Seluruh **11 tabel** memiliki `relrowsecurity = true` di `pg_class` (tidak ada tabel tanpa RLS di `public`).
  - Seluruh **23 policy** secara eksplisit memakai `TO authenticated` (tidak ada `auth.role()` yang deprecated) dan membungkus pemanggilan fungsi auth/helper dalam `(SELECT ...)` (advisor `auth_rls_initplan` = `0`).
  - Role `anon` memiliki `anon_any = false` pada seluruh 11 tabel dan view `household_member_balances`.
  - Role `authenticated` hanya memiliki hak `SELECT` (`relacl: authenticated=r/postgres`) pada `household_members`, `expenses`, `expense_shares`, `settlements`, dan `audit_logs`.
- [`00005_views_and_household_rpcs.sql`](../supabase/migrations/00005_views_and_household_rpcs.sql) baris `4–87`:
  - View `public.household_member_balances` terbukti memiliki `reloptions = ["security_invoker=true"]` di `pg_class` dan bersifat non-updatable di `information_schema.views` (`is_updatable = 'NO'`, `is_insertable_into = 'NO'`).
- Pemisahan PII: `public.profile_sensitive_details` (baris `75–86` di `00004`) bersifat *self-only*, dan `public.get_household_member_directory` (baris `488–563` di `00005`) memasking `phone` & `payment_info` sesuai visibilitas pemilik serta selalu mengembalikan `NULL` untuk mantan anggota (`status <> 'active'`).

### 1.5 Buku Besar, Household Advisory Lock 64-bit & Conditional Blocking (`00005` & `00006`)
- Role `authenticator` memiliki `statement_timeout=8s` dan `lock_timeout=8s` (terbukti dari `pg_db_role_setting`), mencegah transaksi lock macet tak terbatas.
- Seluruh RPC mutasi finansial dan keanggotaan (`#2` saat join, `#3`, `#4`, `#7`, `#8`, `#9`, `#10`, `#11`, `#12`, `#13`, `#14`) memanggil `private.acquire_household_ledger_lock` menggunakan `pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_household_id::TEXT, 202601))`.
- Rumus `confirmed_balance`, `pending_out`, `pending_in`, `projected_balance`, `available_debt_to_settle`, dan `available_credit_to_receive` di `00005:48–87` identik secara matematis dengan `src/domain/debt-simplifier.ts:174–203`.
- *Conditional Blocking* (`private.assert_no_pending_settlement_conflict`) dipanggil atomik di dalam transaksi yang sama pada `create_expense_with_shares` (`00006:186`), `amend_expense_with_shares` (`00006:330`), `void_expense` (`00006:426`), dan `reverse_completed_settlement` (`00006:887`) tanpa pernah membatalkan settlement `pending` secara otomatis.

### 1.6 Supabase SSR Helpers, Environment & Dependency Supply-Chain
- [`src/lib/supabase/client.ts`](../src/lib/supabase/client.ts), [`src/lib/supabase/server.ts`](../src/lib/supabase/server.ts), dan [`src/lib/supabase/middleware.ts`](../src/lib/supabase/middleware.ts) hanya membaca `NEXT_PUBLIC_SUPABASE_URL` dan `NEXT_PUBLIC_SUPABASE_ANON_KEY`, tidak merujuk `SUPABASE_SERVICE_ROLE_KEY`, dan memakai `supabase.auth.getUser()` pada middleware (baris `37`).
- `.gitignore` baris `17–18` mengabaikan `.env` dan `.env*.local`.
- [`package.json`](../package.json) & `package-lock.json` (`lockfileVersion: 3`) menggunakan versi exact pinned: `next@15.5.31`, `react@19.1.10`, `react-dom@19.1.10`, `zod@4.6.7`, `@supabase/supabase-js@2.121.0`, `@supabase/ssr@0.12.7`, `vitest@5.1.2`, `postcss@8.5.35`, `sharp@0.35.6`. Seluruh dependency utama tercatat `hasInstallScript: false`.

---

## 2. Daftar Temuan Audit Berdasarkan Tingkat Keparahan

| Tingkat | Jumlah | Daftar ID |
| --- | :---: | --- |
| **Kritis** | `0` | — |
| **Tinggi** | `3` | `HIGH-01`, `HIGH-02`, `HIGH-03` |
| **Sedang** | `5` | `MEDIUM-01`, `MEDIUM-02`, `MEDIUM-03`, `MEDIUM-04`, `MEDIUM-05` |
| **Rendah** | `4` | `LOW-01`, `LOW-02`, `LOW-03`, `LOW-04` |

---

### Temuan Tingkat Tinggi (*High*)

#### `HIGH-01` — Direct `UPDATE` Member Non-Admin pada `public.chore_assignments` Terlalu Luas & Berpotensi Lintas-Household
- **Severity:** Tinggi
- **Sumber:** [`supabase/migrations/00004_rls_and_privileges.sql`](../supabase/migrations/00004_rls_and_privileges.sql) baris `35` & `170–185`
- **Detail Teknis:**
  - `authenticated` memiliki hak `UPDATE` tingkat tabel penuh pada `public.chore_assignments`.
  - Policy `chore_assign_update_assignee_or_admin` (baris `170–185`) mengizinkan `assigned_to = auth.uid()` mengubah **seluruh kolom** (tidak terbatas `status`/`notes`), termasuk `scheduled_date`, `due_at`, `completed_by`, `completed_at`, maupun `chore_id`.
  - Karena `WITH CHECK` mengevaluasi `private.is_household_admin(household_id)` pada nilai `NEW.household_id`, pengguna yang menjadi `member` di Kos 1 tetapi menjadi `admin` di Kos 2 secara teoritis dapat memindahkan baris assignment ke Kos 2 apabila ada `chore_id`/`assigned_to` yang cocok di Kos 2.
- **Dampak:** Bypass integritas jadwal piket (menggeser deadline, memalsukan `completed_by`, melewati logika penjadwalan siklus berikutnya di RPC #6), serta risiko manipulasi kolom `household_id`.
- **Rekomendasi Perbaikan (untuk migrasi maju `00007_phase1_audit_hardening.sql`):**
  - Perketat policy `chore_assign_update_assignee_or_admin` menjadi **admin-only** untuk `UPDATE` langsung (`USING (private.is_household_admin(household_id)) WITH CHECK (private.is_household_admin(household_id))`), sehingga member non-admin menyelesaikan tugas **wajib** melalui RPC #6 `complete_chore_and_schedule_next`.
  - Tambahkan trigger `BEFORE UPDATE` pada `public.chore_assignments` yang melarang perubahan `id`, `household_id`, dan `chore_id`.

#### `HIGH-02` — Validasi `insert_validated_expense_shares` Belum Menegakkan Konsistensi Rumus `equal` dan `percentage` (Hamilton) di Server DB
- **Severity:** Tinggi
- **Sumber:** [`supabase/migrations/00006_financial_ledger_rpcs.sql`](../supabase/migrations/00006_financial_ledger_rpcs.sql) baris `51–107`
- **Detail Teknis:**
  - Helper `private.insert_validated_expense_shares` saat ini hanya memeriksa: peserta unik, anggota aktif, `share_amount >= 0`, `SUM(share_amount) = p_amount`, dan (bila `split_method = 'percentage'`) `SUM(percentage_bps) = 10000`.
  - Fungsi **belum** memverifikasi bahwa:
    - Untuk `p_split_method = 'equal'`, setiap peserta menerima `floor(p_amount / n) + (1 jika urutan user_id ASC < remainder)`.
    - Untuk `p_split_method = 'percentage'`, setiap `share_amount` cocok dengan hasil metode *Largest Remainder (Hamilton)* dari `p_amount * percentage_bps / 10000`.
- **Dampak:** Penyerang terautentikasi yang memanggil RPC `create_expense_with_shares` atau `amend_expense_with_shares` langsung via PostgREST dapat melabeli transaksi sebagai `equal` (atau `percentage` 50%/50%) sambil membebankan `100%` nominal kepada satu penghuni lain selama totalnya masih sama dengan `p_amount`.
- **Rekomendasi Perbaikan:**
  - Di dalam `private.insert_validated_expense_shares`, hitung ulang ekspektasi share secara deterministik menggunakan integer SQL (`DIV`/`MOD` dan `ROW_NUMBER() OVER (ORDER BY ...)`) untuk `equal` dan `percentage` (Hamilton, tie-breaker `user_id::text ASC`), dan `RAISE EXCEPTION 'SHARE_CALCULATION_MISMATCH'` jika ada satu baris pun yang tidak identik.

#### `HIGH-03` — *Migration History Drift* antara `supabase_migrations.schema_migrations` dan File Migrasi Lokal (`00005` & `00006`)
- **Severity:** Tinggi
- **Sumber:**
  - Katalog live `supabase_migrations.schema_migrations` versi `20261226093734` (`00005_views_and_household_rpcs`) dan `20261226093817` (`00006_financial_ledger_rpcs`)
  - File lokal [`00005_views_and_household_rpcs.sql`](../supabase/migrations/00005_views_and_household_rpcs.sql) baris `105–106, 465–468` & [`00006_financial_ledger_rpcs.sql`](../supabase/migrations/00006_financial_ledger_rpcs.sql) baris `566–569`
- **Detail Teknis:**
  - Saat *live integration test*, ditemukan 2 error SQL (`pg_catalog.greatest`/`least` -> `42883`, serta ambiguitas kolom `user_id` di `deactivate_or_leave_member` -> `42702`).
  - Perbaikan kemudian diterapkan ke DB live via `execute_sql` (dibuktikan di `pg_proc`: `assert_no_pending_settlement_conflict` memakai `GREATEST(`, `record_settlement` memakai `LEAST(`, dan `deactivate_or_leave_member` memakai `UPDATE public.household_members AS hm` + alias `psd`) lalu file lokal `00005` & `00006` diedit secara retroaktif.
  - Akibatnya, `supabase_migrations.schema_migrations.statements` pada DB live **masih menyimpan** `pg_catalog.greatest` / `pg_catalog.least` (`has_pg_catalog_greatest = true`) dan belum memuat alias `psd` (`has_psd_alias_in_deactivate = false`).
  - Selain itu, fungsi live `deactivate_or_leave_member` menambahkan `AS hm` di baris `460`, sedangkan file lokal `00005` baris `460` masih menulis `UPDATE public.household_members` (fungsional sama, namun berbeda teks/md5).
- **Dampak:** Tidak memengaruhi keamanan *runtime* saat ini, tetapi merusak *reproducibility* & *drift detection* (`supabase db diff` / `supabase db push` / audit kepatuhan migrasi) pada CI/CD maupun replikasi staging baru.
- **Rekomendasi Perbaikan:**
  - Catat sinkronisasi fungsi definitif secara resmi melalui migrasi maju `00007_phase1_audit_hardening.sql` (tanpa mengubah atau menghapus riwayat `00001`–`00006` di produksi), dan pastikan setiap perubahan skema mendatang **hanya** melalui file migrasi baru.

---

### Temuan Tingkat Sedang (*Medium*)

#### `MEDIUM-01` — Hak Default (`pg_default_acl`), `relacl` View `household_member_balances`, dan `PUBLIC` Schema Usage
- **Severity:** Sedang
- **Sumber:** [`00004_rls_and_privileges.sql`](../supabase/migrations/00004_rls_and_privileges.sql) baris `5–21`, [`00005_views_and_household_rpcs.sql`](../supabase/migrations/00005_views_and_household_rpcs.sql) baris `89–90`, serta bukti live `pg_default_acl`, `pg_class.relacl`, dan `has_schema_privilege`.
- **Detail Teknis:**
  1. `pg_default_acl` bawaan Supabase masih mencatat grant default `arwdDxtm` (tabel), `rwU` (sequence), dan `X` (fungsi) kepada `anon` dan `authenticated` di schema `public` — migrasi `00004` baru mencabut default `EXECUTE` dari `PUBLIC`, belum dari `anon`/`authenticated`.
  2. Pada `pg_class.relacl`, view `public.household_member_balances` masih tercatat `authenticated=arwdDxtm/postgres` (karena `00005:89` hanya melakukan `REVOKE ALL ... FROM PUBLIC, anon`, tanpa `authenticated`). Meski view bersifat non-updatable (`information_schema.views`), hak tersebut melanggar prinsip *least privilege*.
  3. `has_schema_privilege('anon', 'public', 'USAGE')` masih `true` (kemungkinan diwarisi dari `PUBLIC` default Supabase, meskipun seluruh tabel/fungsi/view tidak memberi hak ke `anon`).
- **Dampak:** Tidak menyebabkan kebocoran data saat ini (terbukti `SEC-01` ditolak `42501`), namun setiap tabel/fungsi baru yang lupa diberi `REVOKE` eksplisit di masa depan akan berisiko otomatis terbuka bagi `anon`/`authenticated`.
- **Rekomendasi Perbaikan:**
  - Di migrasi `00007`: tambahkan `REVOKE ALL ON public.household_member_balances FROM PUBLIC, anon, authenticated; GRANT SELECT ON public.household_member_balances TO authenticated;` dan tambahkan `ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;` (serta `SEQUENCES` dan `FUNCTIONS`). Verifikasi `anon` tetap ditolak di `SEC-01`.

#### `MEDIUM-02` — Direct `UPDATE` Admin pada `public.households` Tidak Memvalidasi IANA `timezone` maupun Mengunci `created_by`
- **Severity:** Sedang
- **Sumber:** [`00002_core_tables_and_constraints.sql`](../supabase/migrations/00002_core_tables_and_constraints.sql) baris `18–19` & [`00004_rls_and_privileges.sql`](../supabase/migrations/00004_rls_and_privileges.sql) baris `93–96`
- **Detail Teknis:**
  - Kolom `households.timezone` hanya diperiksa panjang string (`BETWEEN 3 AND 64`), bukan keberadaannya di `pg_catalog.pg_timezone_names` (berbeda dari `create_household_with_admin` baris `146–150`).
  - Admin dapat langsung melakukan `UPDATE` pada `created_by` dan `created_at` karena tidak ada trigger penjaga kolom immutable pada `households`.
- **Dampak:** Jika admin mengisi timezone tidak valid (mis. `'Mars/Olympus'`), seluruh RPC yang memanggil `private.today_in_household_tz` (`create_expense_with_shares`, `amend_expense_with_shares`, `record_settlement`, `reverse_completed_settlement`) akan gagal dengan error PostgreSQL `22023` (DoS tingkat household).
- **Rekomendasi Perbaikan:**
  - Tambahkan trigger `BEFORE UPDATE` pada `public.households` yang memvalidasi `NEW.timezone` ada di `pg_catalog.pg_timezone_names` (`INVALID_TIMEZONE`), melarang perubahan `id`, `created_by`, dan `created_at`, serta memanggil `private.acquire_household_ledger_lock(NEW.id)` bila `NEW.timezone IS DISTINCT FROM OLD.timezone`.

#### `MEDIUM-03` — `inv_update_admin` pada `public.household_invitations` Membolehkan Reaktivasi Undangan & Manipulasi Kolom Hash/Counter
- **Severity:** Sedang
- **Sumber:** [`00002_core_tables_and_constraints.sql`](../supabase/migrations/00002_core_tables_and_constraints.sql) baris `55–74` & [`00004_rls_and_privileges.sql`](../supabase/migrations/00004_rls_and_privileges.sql) baris `115–121`
- **Detail Teknis:**
  - Policy `inv_update_admin` hanya memeriksa `NEW.status IN ('pending', 'revoked')` tanpa memeriksa `OLD.status = 'pending'`.
  - Tidak ada trigger yang mengunci kolom `household_id`, `code_hash`, `token_hash`, `role`, `max_uses`, `use_count`, `created_by`, dan `accepted_*`, atau mewajibkan `revoked_at`/`revoked_by` saat transisi ke `'revoked'`.
- **Dampak:** Admin dapat mengubah undangan `'accepted'`/`'revoked'`/`'expired'` kembali menjadi `'pending'` dengan mereset `use_count = 0` atau memindahkan undangan ke household lain tempat ia juga menjadi admin, serta merusak jejak audit undangan.
- **Rekomendasi Perbaikan:**
  - Tambahkan trigger `BEFORE UPDATE` pada `public.household_invitations` untuk memblokir mutasi kolom identitas/hash/counter oleh `authenticated` dan memaksa transisi `pending -> revoked` saja (mengisi `revoked_by := (SELECT auth.uid())` dan `revoked_at := pg_catalog.now()`), atau pindahkan pencabutan undangan ke RPC `revoke_household_invitation` dan cabut `UPDATE` langsung.

#### `MEDIUM-04` — Ketidakakuratan Nullability & Representasi `BIGINT` (`number`) pada `src/types/database.types.ts`
- **Severity:** Sedang
- **Sumber:** [`src/types/database.types.ts`](../src/types/database.types.ts) baris `213, 269, 653, 823–838, 869, 897, 910, 949–950, 958`
- **Detail Teknis:**
  1. Generator tipe Supabase menghasilkan tipe non-null `string` untuk kolom output RPC yang secara nyata bisa mengembalikan `NULL`:
     - `get_household_member_directory`: `phone: string` & `payment_info: string` (padahal di-masking menjadi `NULL` sesuai privasi).
     - `complete_chore_and_schedule_next`: `next_assignment_id: string` (padahal `NULL` untuk frekuensi `'once'` atau bentrok `ON CONFLICT`).
  2. Seluruh kolom PostgreSQL `BIGINT` (`amount`, `share_amount`, `confirmed_balance`, `pending_out`, dll.) diketik sebagai `number` oleh PostgREST/generator.
- **Dampak:** Risiko `TypeError` di runtime UI/Server Action (Phase 2+) jika developer memercayai tipe generated tanpa null-guard, serta risiko drift dari standar `MoneyString` -> `bigint` jika nilai `number` langsung dipakai dalam aritmatika.
- **Rekomendasi Perbaikan:**
  - Jangan mengedit file generated `src/types/database.types.ts` secara manual (agar tetap sinkron saat re-generate). Buat wrapper tipis bertipe ketat di `src/lib/supabase/rpc-types.ts` (atau boundary mapper per fitur) yang mengetik `phone: string | null`, `payment_info: string | null`, `next_assignment_id: string | null`, serta mengonversi seluruh nilai moneter menjadi `MoneyString` (`BigInt(String(value))`) menggunakan helper `src/domain/money.ts`.

#### `MEDIUM-05` — RPC #12 `cancel_pending_settlement` Belum Terverifikasi Runtime (`NOT VERIFIED`)
- **Severity:** Sedang
- **Sumber:** [`tests/integration/phase1-rls-and-rpc.integration.test.ts`](../tests/integration/phase1-rls-and-rpc.integration.test.ts) baris `1–1026` vs [`00006_financial_ledger_rpcs.sql`](../supabase/migrations/00006_financial_ledger_rpcs.sql) baris `705–782`
- **Detail Teknis:**
  - Dari seluruh 14 RPC, **RPC #12 (`cancel_pending_settlement`)** tidak pernah dipanggil sama sekali di dalam `tests/integration/phase1-rls-and-rpc.integration.test.ts`.
  - Selain itu, beberapa jalur cabang penting belum dieksekusi runtime: `record_settlement` *idempotency replay* (`replayed = true`) dan pencatatan langsung oleh `payee_id` (`status = 'completed'`), serta jalur positif `update_household_member_role` (promosi `member -> admin` dan demosi ketika ada 2 admin).
- **Dampak:** Tidak ada bukti runtime bahwa alur pembatalan `pending` (pelepasan reservasi, kewajiban alasan bagi `payee`/`admin`, opsional bagi `payer`, dan penolakan konfirmasi ulang) bebas dari bug PL/pgSQL seperti yang sebelumnya terjadi pada `deactivate_or_leave_member`.
- **Rekomendasi Perbaikan:**
  - Tambahkan test cases `AUD-TEST-01`, `AUD-TEST-06`, dan `AUD-TEST-07` pada bagian 4 laporan ini sebelum memulai Phase 2.

---

### Temuan Tingkat Rendah (*Low*)

#### `LOW-01` — `UPDATE status = 'expired'` di `accept_household_invitation` Selalu Ter-rollback
- **Severity:** Rendah
- **Sumber:** [`00005_views_and_household_rpcs.sql`](../supabase/migrations/00005_views_and_household_rpcs.sql) baris `241–246`
- **Detail:** `UPDATE public.household_invitations SET status = 'expired'` langsung diikuti `RAISE EXCEPTION 'INVITATION_EXPIRED'` di transaksi yang sama sehingga pembaruan status ke `'expired'` selalu ikut dibatalkan.
- **Dampak:** Status di tabel tetap `'pending'` meskipun sudah melewati `expires_at` (akses tetap aman karena pengecekan `expires_at <= now()` selalu menolak).
- **Rekomendasi:** Hapus `UPDATE` mati tersebut atau tampilkan status `'expired'` secara komputasi (`status = 'pending' AND expires_at <= now()`) di query UI/admin.

#### `LOW-02` — Urutan Otorisasi & Guard Anggota Nonaktif pada `complete_chore_and_schedule_next`
- **Severity:** Rendah
- **Sumber:** [`00005_views_and_household_rpcs.sql`](../supabase/migrations/00005_views_and_household_rpcs.sql) baris `592–641`
- **Detail:**
  1. `SELECT ... FOR UPDATE` dijalankan sebelum memeriksa `private.is_household_member(v_assign.household_id)`, memungkinkan user lintas-household mengunci baris sementara (sebelum ditolak `FORBIDDEN_NOT_MEMBER`) serta membedakan `CHORE_ASSIGNMENT_NOT_FOUND` vs `FORBIDDEN_NOT_MEMBER`.
  2. Ketika menjadwalkan siklus berikutnya (baris `637–640`), RPC tidak memeriksa apakah `v_assign.assigned_to` masih berstatus `'active'`.
- **Dampak:** Risiko enumerasi UUID kecil & tugas berulang dapat terus dibuat atas nama mantan penghuni kos.
- **Rekomendasi:** Pindahkan pemeriksaan `is_household_member` sebelum mengambil row lock atau gunakan error generik, dan hanya jadwalkan siklus otomatis jika `assigned_to` masih `'active'`.

#### `LOW-03` — Konsistensi Replay Check `reverse_completed_settlement` & Preferensi `active_household_id`
- **Severity:** Rendah
- **Sumber:** [`00006_financial_ledger_rpcs.sql`](../supabase/migrations/00006_financial_ledger_rpcs.sql) baris `841–851` dan [`00005_views_and_household_rpcs.sql`](../supabase/migrations/00005_views_and_household_rpcs.sql) baris `167–168, 297–298`
- **Detail:**
  1. Pada `reverse_completed_settlement`, blok replay check `idempotency_key` belum memeriksa `v_existing_rev.created_by = v_uid` (berbeda dari `record_settlement`).
  2. `create_household_with_admin` dan `accept_household_invitation` menggunakan `COALESCE(active_household_id, EXCLUDED.active_household_id)` sehingga tidak mengubah preferensi redirect saat pengguna sengaja bergabung/membuat household ke-2 (perlu diketahui untuk UX Phase 2).
- **Dampak:** Minor; pada `reverse_completed_settlement` UUID `idempotency_key` acak dan hanya `payee`/`admin` yang lolos cek sebelumnya.
- **Rekomendasi:** Tambahkan kondisi `AND v_existing_rev.created_by = v_uid` pada `00007` dan tangani pembaruan preferensi `active_household_id` secara eksplisit di UX switcher Phase 2.

#### `LOW-04` — Ketergantungan Manual `supabase/seed.sql` pada `npm.cmd run test:integration`
- **Severity:** Rendah
- **Sumber:** [`tests/integration/phase1-rls-and-rpc.integration.test.ts`](../tests/integration/phase1-rls-and-rpc.integration.test.ts) baris `1–6, 99–105` dan [`supabase/seed.sql`](../supabase/seed.sql) baris `1–65`
- **Detail:** Integration test mengasumsikan 5 akun `sec-*@kosmate.test` sudah ada dari `supabase/seed.sql` (yang memang tidak boleh dijalankan di produksi) dan tidak melakukan *self-teardown* otomatis karena trigger `IMMUTABLE_LEDGER`.
- **Dampak:** Menjalankan ulang suite berulang kali di staging akan meninggalkan baris household uji kecuali dibersihkan manual dengan prosedur superuser.
- **Rekomendasi:** Pastikan CI/staging menjalankan `test:integration` terhadap database *ephemeral* (mis. Supabase branch / Docker lokal saat aktif).

---

## 3. Matriks Status Verifikasi (`VERIFIED` vs `NOT VERIFIED`)

| Komponen / RPC | Statis (Kode & Katalog Live) | Uji Runtime Live DB | Status Akhir |
| --- | :---: | :---: | :---: |
| Migrasi `00001`–`00004` | Lulus | Lulus (`SEC-01..17`) | **VERIFIED** *(catatan `HIGH-01`, `MEDIUM-01..03`)* |
| Migrasi `00005`–`00006` (drift riwayat) | Ada drift `schema_migrations` | Runtime DB terpasang | **DRIFT (`HIGH-03`)** |
| View `household_member_balances` | `security_invoker=true`, non-updatable | Lulus (`SUM=0`) | **VERIFIED** *(catatan `relacl` `MEDIUM-01`)* |
| RPC #1 `create_household_with_admin` | `DEFINER`, `search_path=""`, authz OK | Lulus | **VERIFIED** |
| RPC #2 `accept_household_invitation` | `DEFINER`, `FOR UPDATE`, hash SHA-256 | Lulus (`SEC-14`) | **VERIFIED** *(catatan `LOW-01`)* |
| RPC #3 `update_household_member_role` | `DEFINER`, lock, last-admin guard | Hanya jalur gagal (`LAST_ADMIN`, `FORBIDDEN_NOT_MEMBER`) | **PARTIAL (`NOT VERIFIED` jalur positif 2 admin)** |
| RPC #4 `deactivate_or_leave_member` | `DEFINER`, lock, cek saldo `0` | Lulus (`SEC-12` & non-zero block) | **VERIFIED** |
| RPC #5 `get_household_member_directory` | `DEFINER`, active-only, masking | Lulus (`SEC-12`, `SEC-13`) | **VERIFIED** |
| RPC #6 `complete_chore_and_schedule_next` | `DEFINER`, `FOR UPDATE`, `ON CONFLICT` | Lulus (member non-admin weekly) | **VERIFIED** *(catatan `LOW-02`)* |
| RPC #7 `create_expense_with_shares` | `DEFINER`, lock, Conditional Blocking | Lulus (`FIN-06/07/15/16/17/18/19`) | **VERIFIED** *(catatan `HIGH-02`)* |
| RPC #8 `amend_expense_with_shares` | `DEFINER`, lock, 4-step, Conditional Blocking | Lulus (`FIN-09`) | **VERIFIED** *(catatan `HIGH-02`)* |
| RPC #9 `void_expense` | `DEFINER`, lock, Conditional Blocking | Lulus (`SEC-08`, `FIN-10`) | **VERIFIED** |
| RPC #10 `record_settlement` | `DEFINER`, lock, idempotency, cap | Lulus (`SEC-09/10/16`, `FIN-11/18`) | **PARTIAL (`NOT VERIFIED` replay & payee direct)** |
| RPC #11 `confirm_settlement` | `DEFINER`, lock, re-check balance | Lulus (`SEC-10`, `FIN-19`) | **VERIFIED** |
| **RPC #12 `cancel_pending_settlement`** | `DEFINER`, lock, reason check | **Belum dipanggil sama sekali** | **`NOT VERIFIED` (`MEDIUM-05`)** |
| RPC #13 `reverse_completed_settlement` | `DEFINER`, lock, unique reversal, CB | Lulus (`FIN-12`) | **VERIFIED** *(catatan `LOW-03`)* |
| RPC #14 `remind_or_escalate_pending_settlement` | `DEFINER`, lock, 24h rate limit | Lulus (`SEC-18`, `FIN-13`) | **VERIFIED** |
| `src/types/database.types.ts` | Diinspeksi seluruh 1.191 baris | Terkompilasi `tsc --noEmit` | **PARTIAL (`MEDIUM-04`)** |
| `src/lib/supabase/middleware.ts` | Statis OK (`getUser()`) | Belum dihubungkan ke `src/middleware.ts` (Phase 2) | **NOT VERIFIED (end-to-end cookie flow)** |
| `package.json` & `package-lock.json` | Exact pinned, `lockfileVersion: 3` | `npm.cmd audit` = `0 vulnerabilities` | **VERIFIED** |

---

## 4. Test Tambahan yang Diperlukan

| ID Test | Skenario | Hasil yang Diharapkan |
| --- | --- | --- |
| `AUD-TEST-01` | `cancel_pending_settlement`: (a) `payer` tanpa alasan, (b) `payee`/`admin` tanpa alasan, (c) `payee`/`admin` dengan alasan, (d) member pihak ke-3, (e) `confirm_settlement` setelah `'cancelled'` | (a) & (c) sukses dan melepas reservasi; (b) `REASON_REQUIRED`; (d) `FORBIDDEN_ACTOR`; (e) `SETTLEMENT_NOT_PENDING` |
| `AUD-TEST-02` | Member non-admin mencoba `UPDATE` langsung `public.chore_assignments` (`scheduled_date`, `due_at`, `household_id` lintas kos) | Ditolak RLS (`42501` / 0 baris terpengaruh) dan `household_id` terkunci trigger |
| `AUD-TEST-03` | Memanggil `create_expense_with_shares` & `amend_expense_with_shares` langsung dengan `split_method = 'equal'` atau `'percentage'` namun `share_amount` dipalsukan (`SUM` tetap sama dengan `p_amount`) | Ditolak `SHARE_CALCULATION_MISMATCH` |
| `AUD-TEST-04` | Admin mencoba `UPDATE` `public.households` dengan `timezone = 'Mars/Olympus'` atau mengubah `created_by` | Ditolak `INVALID_TIMEZONE` / kolom immutable |
| `AUD-TEST-05` | Admin mencoba `UPDATE` `public.household_invitations` dari `'accepted'`/`'revoked'` ke `'pending'` atau mengubah `code_hash`/`use_count` | Ditolak trigger immutability undangan |
| `AUD-TEST-06` | `record_settlement` dengan `idempotency_key` sama (`replayed = true`), parameter berbeda (`IDEMPOTENCY_KEY_CONFLICT`), dan pencatatan langsung oleh `payee_id` | Replay mengembalikan baris sama tanpa duplikat; konflik ditolak; pencatatan oleh `payee` langsung `'completed'` |
| `AUD-TEST-07` | `update_household_member_role` promosi `member -> admin`, demosi kembali `admin -> member` (2 admin aktif), dan percobaan oleh `member` biasa | Promosi/demosi sukses dengan `audit_logs`; member ditolak `FORBIDDEN_NOT_ADMIN` |
| `AUD-TEST-08` | `complete_chore_and_schedule_next` pada tugas `'once'` dan pada tugas berulang yang `assigned_to`-nya sudah `'inactive'` | `next_assignment_id = null` pada keduanya |

---

## 5. Kesimpulan Kelayakan Menuju Phase 2 (*Gate Decision*)

> **Status Pasca Phase 1.1 (`00007_phase1_audit_hardening.sql`):** **`READY FOR PHASE 2`** (seluruh temuan `HIGH-01..03`, `MEDIUM-01..05`, dan `LOW-01..03` telah **RESOLVED & VERIFIED**; detail lengkap ada di [`docs/PHASE1_1_COMPLETION_REPORT.md`](./PHASE1_1_COMPLETION_REPORT.md) dan [`docs/MIGRATION_RECONCILIATION.md`](./MIGRATION_RECONCILIATION.md)).

### Tabel Status Akhir Seluruh Temuan Audit

| ID | Tingkat | Status Akhir | Bukti Verifikasi |
| --- | :---: | :---: | --- |
| `HIGH-01` | Tinggi | **RESOLVED & VERIFIED** | `00007` mencabut `UPDATE` langsung `chore_assignments`, menghapus `chore_assign_update_assignee_or_admin`, menambah `trg_chores_guard` & `trg_chore_assignments_guard` (`tgenabled = 'O'`); katalog `chore_assign_auth_update = false`; lulus `AUD-TEST-02`. |
| `HIGH-02` | Tinggi | **RESOLVED & VERIFIED** | `00007` memperbarui `private.insert_validated_expense_shares` dengan rekalkulasi integer/BIGINT `equal` & Hamilton `percentage` (`COLLATE "C" ASC`); lulus `AUD-TEST-03`. |
| `HIGH-03` | Tinggi | **RESOLVED & DOCUMENTED** | Konvergensi fungsi melalui migrasi maju `00007` (`20261226161903`) tanpa mengubah/menghapus `00001`–`00006`; terdokumentasi di [`MIGRATION_RECONCILIATION.md`](./MIGRATION_RECONCILIATION.md). |
| `MEDIUM-01` | Sedang | **RESOLVED & VERIFIED** | Katalog live membuktikan `anon_public_usage = false`, `balance_view_relacl = authenticated=r/postgres`, dan `default_acls_public` role `postgres` bersih dari `anon`/`authenticated`. *(Catatan: `supabase_admin` managed defaults tidak dapat diubah oleh `postgres`.)* |
| `MEDIUM-02` | Sedang | **RESOLVED & VERIFIED** | Trigger `trg_households_guard` memvalidasi IANA `timezone`, mengunci `id`/`created_by`/`created_at`, dan mengambil advisory lock saat `timezone` berubah; lulus `AUD-TEST-04`. |
| `MEDIUM-03` | Sedang | **RESOLVED & VERIFIED** | Policy `inv_update_admin` diperketat (`pending -> revoked`), constraint `household_invitations_revoked_audit_check` & trigger `trg_invitations_guard` aktif; lulus `AUD-TEST-05`. |
| `MEDIUM-04` | Sedang | **RESOLVED & VERIFIED** | `src/types/database.types.ts` diregenerasi dan wrapper ketat [`src/lib/supabase/rpc.ts`](../src/lib/supabase/rpc.ts) (plus unit test) menangani nullability eksplisit & konversi aman `BIGINT` <-> `bigint`/`MoneyString`; lulus `AUD-TEST-08`. |
| `MEDIUM-05` | Sedang | **RESOLVED & VERIFIED** | Seluruh **14/14 RPC** kini terverifikasi saat *runtime* termasuk `cancel_pending_settlement` (`AUD-TEST-01`), `record_settlement` replay/direct (`AUD-TEST-06`), dan `update_household_member_role` positif (`AUD-TEST-07`). |
| `LOW-01` | Rendah | **RESOLVED & VERIFIED** | `UPDATE status = 'expired'` mati dihapus dari `accept_household_invitation` di `00007`. |
| `LOW-02` | Rendah | **RESOLVED & VERIFIED** | `complete_chore_and_schedule_next` mengecek membership sebelum `FOR UPDATE` dan melewati jadwal ulang bila `assigned_to` sudah `inactive`; lulus `AUD-TEST-08`. |
| `LOW-03` | Rendah | **RESOLVED & VERIFIED** | `reverse_completed_settlement` replay check menambahkan `AND v_existing_rev.created_by = v_uid` di `00007`. *(Preferensi UX `active_household_id` multi-household ditangani di Phase 2.)* |
| `LOW-04` | Rendah | **MITIGATED** | 5 akun uji `supabase/seed.sql` dibiarkan tersedia di proyek staging `rmczgjbaeozflinrbgrk` agar `npm.cmd run test:integration` dapat dijalankan ulang tanpa SQL destruktif. |

*(Catatan: integrasi end-to-end cookie middleware `src/middleware.ts` memang dijadwalkan untuk **Phase 2** bersama halaman Authentication.)*
