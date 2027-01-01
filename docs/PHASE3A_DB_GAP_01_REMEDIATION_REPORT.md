# KosMate — Phase 3A `DB-GAP-01` Review Remediation Report

**Tanggal:** 31 Desember 2026  
**Status Sebelumnya:** `CONDITIONALLY APPROVED`  
**Target Proyek Supabase:** `kosmate` (`rmczgjbaeozflinrbgrk`) — PostgreSQL `17.12.0.012`, region `ap-southeast-1`  
**Scope:** Draft migration `00011` dan test plan `DB-GAP-01` saja *(migrasi belum diterapkan; nol perubahan `src/`, `tests/`, maupun `00001`–`00010`)*  
**Status Akhir:** **`READY FOR FINAL MIGRATION APPROVAL`**

---

## 1. Ringkasan Eksekutif

Seluruh 4 poin perbaikan review atas rancangan `DB-GAP-01` (*cross-instance idempotency* untuk `public.create_expense_with_shares`) telah diselesaikan pada draft migrasi [`00011_phase3_expense_idempotency.sql`](../supabase/migrations/00011_phase3_expense_idempotency.sql) dan rencana pengujian [`PHASE3A_EXPENSE_IDEMPOTENCY_TEST_PLAN.md`](./PHASE3A_EXPENSE_IDEMPOTENCY_TEST_PLAN.md).

Verifikasi *read-only* terhadap katalog PostgreSQL *live* (`rmczgjbaeozflinrbgrk`) mengonfirmasi:
- Schema `private` **tidak memiliki** objek *pre-existing* bernama `expense_creation_idempotency`, `idx_expense_creation_idem_user_id`, maupun `idx_expense_creation_idem_expense_hh` (`[]`).
- `list_migrations` tetap berakhir pada `00010_household_invitation_rpcs_and_guards` (`20261227040852`). Migrasi `00011` **belum diterapkan**.

---

## 2. Rincian Penyelesaian Setiap Poin Review

| # | Poin Review | Status | Perubahan Konkret yang Dilakukan |
| :---: | --- | :---: | --- |
| **1** | **Hapus `IF NOT EXISTS` yang dapat menyembunyikan schema/constraint mismatch** | **RESOLVED** | Pada [`00011_phase3_expense_idempotency.sql`](../supabase/migrations/00011_phase3_expense_idempotency.sql):<br/>- `CREATE TABLE IF NOT EXISTS private.expense_creation_idempotency` → **`CREATE TABLE private.expense_creation_idempotency`** (gagal cepat `42P07` bila tabel tak terduga sudah ada).<br/>- `CREATE INDEX IF NOT EXISTS idx_expense_creation_idem_user_id` → **`CREATE INDEX idx_expense_creation_idem_user_id`**.<br/>- `CREATE INDEX IF NOT EXISTS idx_expense_creation_idem_expense_hh` → **`CREATE INDEX idx_expense_creation_idem_expense_hh`**.<br/>- `DROP FUNCTION IF EXISTS public.create_expense_with_shares(...)` (9-argumen pada migrasi maju) → **`DROP FUNCTION public.create_expense_with_shares(...)`** (gagal cepat bila terjadi drift signature dari `00006`, mencegah overload ambigu `42725`).<br/>- *Catatan:* `IF EXISTS` tetap dipertahankan hanya di komentar dokumentasi prosedur rollback; `CREATE OR REPLACE FUNCTION` pada fungsi baru aman karena menimpa definisi penuh, bukan melewati pembuatan. |
| **2** | **Perkuat `EXP-IDEM-05` & `EXP-IDEM-06` dengan Readiness Barrier** | **RESOLVED** | Pada [`PHASE3A_EXPENSE_IDEMPOTENCY_TEST_PLAN.md`](./PHASE3A_EXPENSE_IDEMPOTENCY_TEST_PLAN.md) Bagian 2 & 3:<br/>- Mengganti ketergantungan pada `startAtEpochMs` tetap dengan **protokol IPC dua-tahap `READY` → `RELEASE`** (`stdio: ["ignore", "pipe", "pipe", "ipc"]`).<br/>- Parent menunggu **`readyCount === 2`** (fail-closed timeout 15 detik + `SIGKILL` bila salah satu gagal sebelum siap) sebelum mem-broadcast `RELEASE`.<br/>- Setiap worker mencatat `readyAtEpochMs`/`Iso`, `requestStartedAtEpochMs`/`Iso`, dan `requestEndedAtEpochMs`/`Iso`.<br/>- Assertion wajib: PID terpisah (`w1.pid !== w2.pid !== process.pid`), urutan barrier (`max(readyAtEpochMs) <= min(requestStartedAtEpochMs)`), hasil RPC (`[false, true]` untuk `05`, `1 sukses + 1 IDEMPOTENCY_KEY_CONFLICT` untuk `06`), serta **verifikasi state akhir 5 objek DB** (`expenses`, `expense_shares`, `private.expense_creation_idempotency`, `audit_logs`, dan `household_member_balances`). |
| **3** | **Key Unik per Eksekusi & Verifikasi Rollback Ter-Scope `(household_id, user_id, idempotency_key)`** | **RESOLVED** | Pada Bagian 1.1 & `EXP-IDEM-10..12`:<br/>- Mewajibkan `runId` dinamis dan `crypto.randomUUID()` baru per test case (melarang UUID statis/hardcoded).<br/>- Menetapkan **verifikasi rollback 2 lapis** tepat pada scope `(household_id, user_id, idempotency_key)`:<br/>  1. *Lapis 1 (Audit SQL read-only langsung sebelum key dipakai ulang):* `COUNT(*) = 0` di `private.expense_creation_idempotency` beserta `0` baris orphan di `expenses`, `expense_shares`, dan `audit_logs`.<br/>  2. *Lapis 2 (Otomatis Vitest tanpa `service_role`):* assert `0` baris `expenses`/`expense_shares`/`audit_logs` baru + **gunakan ulang key yang sama dengan payload valid yang *berbeda*** (`EXP-IDEM-12`) dan wajib mengembalikan `replayed = false` (bila masih ada record orphan, akan ditolak `IDEMPOTENCY_KEY_CONFLICT`). |
| **4** | **Klarifikasi `EXP-IDEM-03`: Error In-RPC vs Pre-RPC Parameter Conversion** | **RESOLVED** | Dipecah eksplisit menjadi dua test case terpisah:<br/>- **`EXP-IDEM-03A` (In-RPC Payload Mismatch):** argumen SQL bertipe valid (termasuk `p_shares` JSONB valid secara sintaks namun malformed secara semantik seperti `'null'::jsonb`, `'{}'::jsonb`, `'[]'::jsonb`, `'[123]'::jsonb`, UUID/nominal rusak di dalam JSONB) → dieksekusi sampai Langkah 6 RPC dan wajib mengembalikan **`IDEMPOTENCY_KEY_CONFLICT`**.<br/>- **`EXP-IDEM-03B` (Pre-RPC Parameter Coercion / PostgREST Binding Errors):** argumen *top-level* yang gagal konversi tipe sebelum PL/pgSQL berjalan (`"not-a-uuid"`, invalid enum, `"abc"`/`"12.34"` untuk `BIGINT`, `"2026-02-30"`, dan raw JSON rusak) → ditolak dengan **`22P02`, `22003`, `22007`, `22008`, atau HTTP `400 PGRST102`**, tanpa mengubah database. |

---

## 3. Bukti Preservasi & Kepatuhan Batasan

- **Migrasi `00001`–`00010`:** 100% utuh, tidak diubah.
- **Kode aplikasi (`src/`), pengujian (`tests/`), dan dependency (`package.json`, `package-lock.json`):** 100% utuh, tidak diubah.
- **Dokumen desain [`PHASE3A_EXPENSE_IDEMPOTENCY_DESIGN.md`](./PHASE3A_EXPENSE_IDEMPOTENCY_DESIGN.md):** tetap konsisten, tidak diubah.
- **Database *live* (`rmczgjbaeozflinrbgrk`):** tidak ada DDL, DML, perubahan RLS, grants, policies, maupun RPC. `list_migrations` berakhir di `00010_household_invitation_rpcs_and_guards` (`20261227040852`).
- **Implementasi UI Phase 3A:** belum dimulai.

### Daftar File yang Direvisi / Ditambahkan

1. Direvisi: [`supabase/migrations/00011_phase3_expense_idempotency.sql`](../supabase/migrations/00011_phase3_expense_idempotency.sql)
2. Direvisi: [`docs/PHASE3A_EXPENSE_IDEMPOTENCY_TEST_PLAN.md`](./PHASE3A_EXPENSE_IDEMPOTENCY_TEST_PLAN.md)
3. Baru: [`docs/PHASE3A_DB_GAP_01_REMEDIATION_REPORT.md`](./PHASE3A_DB_GAP_01_REMEDIATION_REPORT.md)

---

**Status Akhir: `READY FOR FINAL MIGRATION APPROVAL`**

*Menunggu persetujuan final sebelum menerapkan `00011_phase3_expense_idempotency.sql` dan menjalankan verifikasi `EXP-IDEM-01` s.d. `EXP-IDEM-14`.*
