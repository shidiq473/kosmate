# KosMate — Prosedur Rekonsiliasi Riwayat Migrasi (`00001`–`00007`)

**Versi Dokumen:** 1.0 (Phase 1.1)  
**Tanggal:** 26 Desember 2026  
**Proyek Supabase:** `kosmate` (`rmczgjbaeozflinrbgrk`) — PostgreSQL `17.12.0.012`

---

## 1. Latar Belakang Drift (`HIGH-03`)

Selama pengujian integrasi *live* pada akhir **Phase 1**, ditemukan 2 error PL/pgSQL:
1. `pg_catalog.greatest(bigint, bigint)` dan `pg_catalog.least(bigint, bigint)` gagal dengan SQLSTATE `42883` karena `GREATEST`/`LEAST` merupakan konstruksi sintaks SQL PostgreSQL (bukan fungsi di dalam `pg_catalog`).
2. `public.deactivate_or_leave_member` gagal dengan SQLSTATE `42702` (`column reference "user_id" is ambiguous`) karena kolom `RETURNS TABLE (user_id, ...)` bertabrakan dengan `WHERE user_id = ...` pada `UPDATE public.profile_sensitive_details`.

Kedua perbaikan sempat diterapkan langsung ke database *live* melalui `execute_sql` dan disinkronkan secara retroaktif ke file lokal `00005` dan `00006`. Akibatnya, rekaman `supabase_migrations.schema_migrations` di database *live* untuk versi `20261226093734` (`00005`) dan `20261226093817` (`00006`) masih menyimpan versi SQL sebelum perbaikan.

---

## 2. Tabel Rekonsiliasi Riwayat Migrasi

| Versi di `schema_migrations` | Nama Migrasi | Status Historis | Penjelasan Drift & Konvergensi |
| --- | --- | --- | --- |
| `20261226093549` | `00001_schemas_enums_and_config` | **MATCH** | Tidak ada drift. |
| `20261226093621` | `00002_core_tables_and_constraints` | **MATCH** | Tidak ada drift. |
| `20261226093651` | `00003_indexes_and_triggers` | **MATCH** | Tidak ada drift. |
| `20261226093706` | `00004_rls_and_privileges` | **MATCH** | Tidak ada drift (diperkeras maju oleh `00007`). |
| `20261226093734` | `00005_views_and_household_rpcs` | **RECONCILED BY `00007`** | Rekaman `schema_migrations` lama memuat `pg_catalog.greatest` & `UPDATE` tanpa alias `psd`; file lokal & DB *live* sama-sama sudah dikonvergensikan ke definisi kanonis melalui `00007_phase1_audit_hardening`. |
| `20261226093817` | `00006_financial_ledger_rpcs` | **RECONCILED BY `00007`** | Rekaman `schema_migrations` lama memuat `pg_catalog.least`; file lokal & DB *live* sama-sama sudah dikonvergensikan ke definisi kanonis melalui `00007_phase1_audit_hardening`. |
| `20261226161903` | `00007_phase1_audit_hardening` | **CANONICAL** | Migrasi maju non-destruktif yang menyatukan seluruh definisi fungsi (`assert_no_pending_settlement_conflict`, `deactivate_or_leave_member`, `record_settlement`, `reverse_completed_settlement`, `accept_household_invitation`, `complete_chore_and_schedule_next`, `insert_validated_expense_shares`) beserta seluruh guard audit Phase 1.1. |

> **Kebijakan Wajib:** Riwayat `00001`–`00006` di `supabase_migrations.schema_migrations` **tidak pernah dihapus, di-edit, atau di-rewrite**. Seluruh konvergensi dilakukan melalui migrasi maju `00007_phase1_audit_hardening.sql`.

---

## 3. Prosedur Membangun Database Baru dari Kosong (*Reproducible Bootstrap*)

Untuk environment baru (lokal Docker Supabase, Supabase branch/staging baru, atau produksi baru):

1. Jalankan seluruh file migrasi **secara berurutan** dari database kosong:
   - `supabase/migrations/00001_schemas_enums_and_config.sql`
   - `supabase/migrations/00002_core_tables_and_constraints.sql`
   - `supabase/migrations/00003_indexes_and_triggers.sql`
   - `supabase/migrations/00004_rls_and_privileges.sql`
   - `supabase/migrations/00005_views_and_household_rpcs.sql`
   - `supabase/migrations/00006_financial_ledger_rpcs.sql`
   - `supabase/migrations/00007_phase1_audit_hardening.sql`
   - *(Dengan Supabase CLI: `supabase db reset` / `supabase db push`.)*
2. Pastikan PostgREST hanya mengekspos `schemas = ["public"]` (sesuai [`supabase/config.toml`](../supabase/config.toml)).
3. **Khusus lokal/staging testing (JANGAN di produksi):** jalankan `supabase/seed.sql` untuk menyiapkan 5 akun uji `sec-*@kosmate.test`.
4. Jalankan verifikasi `npm.cmd run test:integration` untuk memastikan seluruh 17 test group (Phase 1 + `AUD-TEST-01..08`) lulus.

---

## 4. Verifikasi Pra-Penerapan `00007`

Sebelum `00007_phase1_audit_hardening.sql` diterapkan permanen ke proyek `rmczgjbaeozflinrbgrk`:
- Dilakukan pemeriksaan statis rantai migrasi `00001`–`00007` (`STATIC_MIGRATION_CHECK: CLEAN`, tidak ada `pg_catalog.greatest`/`pg_catalog.least` tersisa).
- Dilakukan uji *subtransaction rollback* (`BEGIN; ... ROLLBACK;`) pada PostgreSQL `17.12.0.012` untuk memastikan seluruh DDL trigger, pencabutan privilege, dan kalkulasi integer `equal`/`percentage` Hamilton terkompilasi tanpa error dan tidak meninggalkan efek samping.
- Setelah `00007` diterapkan lewat `apply_migration` (`20261226161903`), seluruh 7 migrasi diverifikasi dengan `list_migrations`, pemeriksaan katalog `pg_proc`/`pg_class`/`pg_policies`/`pg_trigger`/`pg_default_acl`, serta **17/17 live integration tests**.

*Catatan Lingkungan:* Docker daemon lokal tidak aktif dan PostgreSQL lokal (`psql`/`initdb`) tidak terpasang di mesin ini, serta akun organisasi berada pada tier Free (tidak membuat branch berbayar). Karena itu, uji *clean-build* rantai `00001`–`00007` diverifikasi secara statis + uji *transactional dry-run* `00007` di PostgreSQL `17.12` tanpa SQL destruktif. **Saat CI/Docker lokal aktif sebelum rilis produksi, direkomendasikan menjalankan 1x `supabase db reset` dari nol sebagai verifikasi tambahan.**

---

## 5. Aturan Tata Kelola Migrasi ke Depan (Phase 2+)

1. **Dilarang** mengubah DDL atau fungsi secara langsung lewat `execute_sql` di database persisten tanpa membuat file migrasi baru (`00008_*.sql`, dst.).
2. **Dilarang** mengedit secara retroaktif file migrasi yang sudah diterapkan (`00001`–`00007`).
3. Seluruh migrasi baru wajib:
   - Memakai `SET search_path = ''` dan referensi *schema-qualified*.
   - Diakhiri `REVOKE ALL ... FROM PUBLIC, anon, authenticated` dan `GRANT` eksplisit minimal.
   - Diikuti pembaruan `src/types/database.types.ts` dan pengujian integrasi.
