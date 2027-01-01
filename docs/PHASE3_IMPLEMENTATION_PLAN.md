# KosMate — Phase 3 Implementation Plan & Architecture Review (Core Business Modules)

**Tanggal:** 31 Desember 2026  
**Baseline:** Phase 0–2E **`APPROVED`** *(pasca verifikasi manual browser nyata `PASS` pada [PHASE2E_FINAL_BROWSER_TEST_REPORT.md](./PHASE2E_FINAL_BROWSER_TEST_REPORT.md))*  
**Proyek Supabase:** `kosmate` (`rmczgjbaeozflinrbgrk`) — PostgreSQL `17.12.0.012`, region `ap-southeast-1`  
**Mode:** **`PLANNING & ARCHITECTURE REVIEW ONLY`** *(nol kode fitur ditulis, nol migrasi dibuat/dijalankan, nol perubahan DB/RLS/grants/policies/RPC)*  
**Status Akhir:** **`READY FOR PHASE 3 REVIEW`**

---

## Ringkasan Eksekutif

Seluruh fondasi **Phase 0–2** — design tokens, domain engine `bigint` murni, skema PostgreSQL `00001`–`00010` dengan RLS & 17 RPC `SECURITY DEFINER`, autentikasi SSR, profil & privasi kolom, onboarding idempoten lintas-instance, undangan hashed single-use, dan konteks multi-household URL-first (`/h/[householdId]/...`) — telah terverifikasi langsung pada kode sumber aktual dan database *live* `rmczgjbaeozflinrbgrk`.

Dokumen ini menyusun rancangan teknis menyeluruh untuk **Phase 3 — Core Business Modules** yang menutup seluruh sisa ruang lingkup MVP ([PRODUCT_SPEC.md](./PRODUCT_SPEC.md) §4):

1. **Urutan Implementasi yang Direkomendasikan (Ledger-Core-First / Bottom-Up Dependency):**
   - **Phase 3A** — Shared Expenses & Automatic Bill Split *(+ fondasi primitif UI Phase 3 & perluasan bertahap shell navigasi)*
   - **Phase 3B** — Ledger, Debt Simplification & Settlements
   - **Phase 3C** — Household Governance Completion (`/settings` & Member Role / Deactivate / Leave)
   - **Phase 3D** — Chore Scheduler
   - **Phase 3E** — Dashboard, Monthly Financial Report (Recharts) & Production Hardening
2. **Rekomendasi Subphase Pertama:** **Phase 3A — Shared Expenses & Automatic Bill Split**, karena tidak memiliki dependensi hulu selain Phase 2E, seluruh tabel dan 3 RPC-nya sudah *live*, `src/domain/split-calculator.ts` sudah selaras dengan validasi Hamilton SQL di `00007`, serta langsung membentuk fakta buku besar nyata untuk menguji 3B, 3C, dan 3E tanpa mock data.
3. **Evaluasi Skema Database:** Skema `00001`–`00010` **cukup untuk memulai Phase 3A–3C tanpa migrasi wajib**, namun audit SQL *live* menemukan **4 gap/kandidat perbaikan** (`DB-GAP-01` s.d. `DB-GAP-04`) dan **1 catatan perilaku penting** (`DB-NOTE-05`) yang perlu diputuskan bersama sebelum/selama Phase 3 *(tidak ada migrasi yang dibuat pada tahap ini)*.

---

## 1. Hasil Audit Kondisi Aktual (Kode Sumber & Database Live)

Audit dilakukan langsung terhadap file lokal (`src/`, `supabase/`, `tests/`, `package.json`) dan katalog PostgreSQL *live* (`rmczgjbaeozflinrbgrk`) — tidak hanya mengandalkan dokumentasi completion report.

### 1.1 Kondisi Database Live (`rmczgjbaeozflinrbgrk`)

| Aspek | Kondisi Faktual Terverifikasi | Referensi / Catatan |
| --- | --- | --- |
| **Riwayat Migrasi** | **10 migrasi aktif**: `00001_schemas_enums_and_config` (`20261226093549`) s.d. `00010_household_invitation_rpcs_and_guards` (`20261227040852`). Tidak ada `00011`. | `list_migrations` *live* 31 Des 2026 |
| **Eksposur PostgREST** | Hanya `schemas = ["public"]`, `extra_search_path = ["public", "extensions"]`, **`max_rows = 1000`**. Schema `private` tidak diekspos HTTP. | [`supabase/config.toml`](../supabase/config.toml) |
| **Tabel & RLS** | **12 tabel** seluruhnya `relrowsecurity = true`: 11 tabel `public` (`profiles`, `profile_sensitive_details`, `households`, `household_members`, `household_invitations`, `expenses`, `expense_shares`, `settlements`, `chores`, `chore_assignments`, `audit_logs`) + `private.household_creation_idempotency` (default-deny). | `pg_class` *live* |
| **View** | 1 view: `public.household_member_balances` (`reloptions = ["security_invoker=true"]`, `relacl = {authenticated=r/postgres}`). | `pg_class` *live* |
| **RPC `SECURITY DEFINER` (`public`)** | **17 RPC**, seluruhnya `prosecdef = true`, `proconfig = ["search_path=\"\""]`, `anon_exec = false`, `auth_exec = true`. 9 RPC household/undangan/keanggotaan/piket + **8 RPC financial ledger** (`create_expense_with_shares`, `amend_expense_with_shares`, `void_expense`, `record_settlement`, `confirm_settlement`, `cancel_pending_settlement`, `reverse_completed_settlement`, `remind_or_escalate_pending_settlement`). | `pg_proc` *live* |
| **Helper `private`** | 18 fungsi (`is_household_member`, `is_household_admin`, `max_transaction_amount_idr` dengan `auth_exec = true` untuk evaluasi RLS/`CHECK`; 15 helper & trigger lain `auth_exec = false`, `anon_exec = false`). | `pg_proc` *live* |
| **Trigger Aktif** | 22 trigger non-internal berstatus `tgenabled = 'O'`, termasuk 4 trigger immutability (`trg_expenses_immutable`, `trg_expense_shares_immutable`, `trg_settlements_immutable`, `trg_audit_logs_immutable`) dan 5 trigger guard (`trg_households_guard`, `trg_invitations_guard`, `trg_chores_guard`, `trg_chore_assignments_guard`, `trg_profiles_guard`/`trg_psd_guard`). | `pg_trigger` *live* |
| **Supabase Security Advisor** | **`0` error**; 1 `INFO` (`rls_enabled_no_policy` default-deny pada `private.household_creation_idempotency`), 17 `WARN` (intentional `SECURITY DEFINER` RPCs untuk `authenticated`), 1 `WARN` pre-existing (`auth_leaked_password_protection` pada Dashboard Auth). | `get_advisors(security)` 31 Des 2026 |
| **Supabase Performance Advisor** | **`0` `unindexed_foreign_keys`**, **`0` `auth_rls_initplan`**, `10` `INFO` (`unused_index` — wajar karena query bisnis Phase 3 belum berjalan). | `get_advisors(performance)` 31 Des 2026 |

**Audit Hak Tabel & Kolom Aktual (`relacl` & `information_schema.column_privileges` untuk `authenticated`):**

| Tabel / View | Privilege Aktual (`authenticated`) | Guard / Policy Kunci |
| --- | --- | --- |
| `expenses`, `expense_shares`, `settlements`, `audit_logs`, `household_members`, `household_member_balances` | **`SELECT` only** (`r`) | Mutasi finansial & keanggotaan **wajib** melalui RPC. |
| `households` | `SELECT`, `UPDATE` (`rw`) | Policy `households_update_admin`, `trg_households_guard` (validasi IANA timezone, advisory lock saat timezone berubah, kunci `id`/`created_by`/`created_at`), `trg_households_audit`. |
| `chores` | `SELECT`, `INSERT`, `UPDATE`, `DELETE` (`arwd`) | Admin-only write RLS + `trg_chores_guard` (kunci `id`/`household_id`/`created_by`/`created_at`). |
| `chore_assignments` | **`SELECT`, `INSERT`, `DELETE` saja** (`ard`) — **`UPDATE` dicabut penuh di `00007`** | `trg_chore_assignments_guard` mengunci `assigned_to`, `scheduled_date`, `due_at` dan memblokir update pasca-`completed`. Penyelesaian wajib via RPC #6 `complete_chore_and_schedule_next`. |
| `profiles` | `SELECT`, `UPDATE (full_name)` | Kolom sistem terkunci; guard `trg_profiles_guard`. |
| `profile_sensitive_details` | `SELECT`, `INSERT`/`UPDATE` per kolom non-sistem | Self-only RLS; `user_id`/`created_at`/`updated_at` terkunci. |

### 1.2 Kondisi Kode Aktual (`src/`, `tests/`, `package.json`)

- **`src/domain/`** (pure TypeScript, bebas React/Next/Supabase):
  - Sudah lengkap & unit-tested: [`constants.ts`](../src/domain/constants.ts) (`MAX_TRANSACTION_AMOUNT_IDR = 50_000_000n`), [`money.ts`](../src/domain/money.ts) (`MoneyString`, `parseUserRupiahInput`, `parsePercentToBps`, `formatRupiah`), [`split-calculator.ts`](../src/domain/split-calculator.ts) (`equal`, `custom`, `percentage` Hamilton dengan tie-breaker ASCII `userId ASC` selaras SQL `COLLATE "C" ASC`), [`debt-simplifier.ts`](../src/domain/debt-simplifier.ts) (`computeHouseholdBalances`, `simplifyDebts`, `validateSettlementRequest`, `validateLedgerMutationAgainstPending`), dan [`date.ts`](../src/domain/date.ts) (IANA timezone, `assertValidAccountingDate`, `getMonthPeriodBounds`, `isPendingSettlementStale`, `canSendSettlementReminder`).
  - **Belum tersedia di `src/domain/`:**
    1. Pure calculator rekonsiliasi Laporan Bulanan (`opening_balance + period_expense_delta + period_settlement_delta = closing_balance` beserta verifikasi `SUM = 0n`).
    2. Helper daftar 6 bulan terakhir & navigasi periode `YYYY-MM` (prev/next month).
    3. Helper konversi `(scheduled_date, local_time, timezone) -> UTC ISO` untuk mengisi `chore_assignments.due_at`.
- **`src/lib/supabase/rpc.ts`**:
  - Baru membungkus **7 RPC + 1 view**: `create_household_with_admin`, `create_household_invitation`, `revoke_household_invitation`, `preview_household_invitation`, `accept_household_invitation`, `get_household_member_directory`, `complete_chore_and_schedule_next`, dan `queryHouseholdMemberBalances`.
  - **Belum memiliki wrapper bertipe ketat untuk 10 RPC *live***:
    1. `update_household_member_role` (RPC #3)
    2. `deactivate_or_leave_member` (RPC #4)
    3. `create_expense_with_shares` (RPC #7)
    4. `amend_expense_with_shares` (RPC #8)
    5. `void_expense` (RPC #9)
    6. `record_settlement` (RPC #10)
    7. `confirm_settlement` (RPC #11)
    8. `cancel_pending_settlement` (RPC #12)
    9. `reverse_completed_settlement` (RPC #13)
    10. `remind_or_escalate_pending_settlement` (RPC #14)
- **`src/features/`**:
  - `chores/`, `dashboard/`, `reports/`, `settlements/` masih berisi `.gitkeep`.
  - `expenses/` baru berisi [`split-preview-workbench.tsx`](../src/features/expenses/components/split-preview-workbench.tsx) (sandbox Phase 0 di halaman `/` dengan `SAMPLE_MEMBERS`). **Komponen ini tidak boleh disentuh pada Phase 3** agar fitur Phase 0–2 tetap utuh.
- **Shell & Navigasi Multi-Household**:
  - [`src/features/households/constants.ts`](../src/features/households/constants.ts): `ALLOWED_HOUSEHOLD_SUBPATHS` baru `["", "/members"]`.
  - [`src/features/households/components/household-nav-links.tsx`](../src/features/households/components/household-nav-links.tsx): sidebar desktop baru 2 item; bottom nav mobile baru 4 item.
  - [`src/app/(dashboard)/h/[householdId]/layout.tsx`](../src/app/(dashboard)/h/%5BhouseholdId%5D/layout.tsx): `<main key={currentHousehold.id}>` memakai `max-w-5xl` (perlu dievaluasi untuk tabel & grafik Phase 3E).
- **Primitif UI (`src/components/ui/` & `feedback/`)**:
  - Tersedia: `AvatarInitials`, `Badge`, `Button`, `Input`, `Label`, `Select`, `Skeleton`, `Surface`, `EmptyState`, `ErrorState`, `PageHeader`.
  - **Perlu ditambahkan pada Phase 3:** `Textarea`, `Dialog` (aksesibel keyboard + `Escape`), `ConfirmDialog` (aksi sensitif/irreversible), `Tabs`, dan `StatusAlert` (generik, menggantikan pemakaian `AuthAlert` di modul bisnis).
- **Dependency (`package.json`) & Baseline Testing**:
  - Next.js `15.5.31`, React `19.1.10`, Zod `4.6.7`, `@supabase/ssr@0.12.7`, `@supabase/supabase-js@2.121.0`, `lucide-react@0.511.0`, Vitest `5.1.2`.
  - **`recharts` belum terpasang** (dibutuhkan khusus pada Phase 3E; wajib exact version pin + verifikasi kompatibilitas React 19 + `npm audit`).
  - `@playwright/test` belum terpasang (verifikasi browser nyata menggunakan panel Chromium bawaan Antigravity sebagaimana Phase 2E, kecuali pengguna menyetujui pemasangan Playwright).
  - Baseline tes eksisting: **18 file unit test / 126 test** + **6 file integration test / 43 test**.

---

## 2. Modul Bisnis Phase 3 & Peta Ketergantungannya

```mermaid
flowchart LR
    P2E["Phase 2E: URL Context & Member Directory"] --> EXP["3A: Expenses & Bill Split"]
    EXP --> SET["3B: Ledger & Settlements"]
    P2E --> GOV["3C: Settings & Member Lifecycle"]
    SET --> GOV
    P2E --> CHO["3D: Chore Scheduler"]
    GOV -.->|"Ex-member guard (LOW-02)"| CHO
    EXP --> DSH["3E: Dashboard & Monthly Reports"]
    SET --> DSH
    CHO --> DSH
    GOV -.->|"Timezone reporting"| DSH
```

| Subphase | Modul & Persyaratan SRS | Rute App Router | Tabel / View | RPC yang Dipakai | Otorisasi Utama |
| --- | --- | --- | --- | --- | --- |
| **3A** | **Shared Expenses & Automatic Bill Split** (`FR-EXP-01..04`, `FR-SPLIT-01..04`) | `/h/[householdId]/expenses`<br/>`/h/[householdId]/expenses/new`<br/>`/h/[householdId]/expenses/[expenseId]` | `expenses`, `expense_shares`, `audit_logs` | #7 `create_expense_with_shares`<br/>#8 `amend_expense_with_shares`<br/>#9 `void_expense` | Create: semua anggota `active`.<br/>Amend/Void: `created_by` atau `admin` aktif. |
| **3B** | **Ledger, Debt Simplification & Settlements** (`FR-SETTLE-01..03`) | `/h/[householdId]/settlements` | `household_member_balances`, `settlements`, `audit_logs` | #5 `get_household_member_directory`<br/>#10 `record_settlement`<br/>#11 `confirm_settlement`<br/>#12 `cancel_pending_settlement`<br/>#13 `reverse_completed_settlement`<br/>#14 `remind_or_escalate_pending_settlement` | View: anggota `active`.<br/>Record: `payer`/`payee`.<br/>Confirm/Reverse: `payee`/`admin`.<br/>Cancel: `payer`/`payee`/`admin`.<br/>Remind: `payer`. Escalate: `payer`/`payee`. |
| **3C** | **Household Governance Completion** (`FR-HH-02`, `FR-HH-06`) | `/h/[householdId]/settings`<br/>`/h/[householdId]/members` *(perluasan)* | `households`, `household_members`, `household_member_balances` | #3 `update_household_member_role`<br/>#4 `deactivate_or_leave_member`<br/>*(+ direct `UPDATE households`)* | Settings & Role: `admin` aktif.<br/>Deactivate: `admin` aktif.<br/>Self-leave: diri sendiri (bukan admin terakhir, saldo & pending `0`). |
| **3D** | **Chore Scheduler** (`FR-CHORE-01..04`) | `/h/[householdId]/chores` | `chores`, `chore_assignments` | #6 `complete_chore_and_schedule_next`<br/>*(+ admin CRUD `chores` & `INSERT/DELETE chore_assignments`)* | Master CRUD & Assign: `admin` aktif.<br/>Complete: `assigned_to` atau `admin` aktif. |
| **3E** | **Dashboard & Monthly Financial Report** (`FR-DASH`, `FR-REPORT`) | `/h/[householdId]` *(upgrade Dashboard)*<br/>`/h/[householdId]/reports` | `expenses`, `expense_shares`, `settlements`, `household_member_balances`, `chore_assignments`, `audit_logs` | #5 `get_household_member_directory`<br/>#6 `complete_chore_and_schedule_next` *(quick complete)* | Seluruh anggota `active` (read-only agregasi + quick check-off piket milik sendiri/admin). |

---

## 3. Evaluasi Urutan Implementasi & Rekomendasi Subphase Pertama

Urutan 3A–3E tidak diterima begitu saja tanpa membandingkan trade-off dependensi, risiko finansial, dan kebutuhan migrasi database.

### 3.1 Perbandingan Tiga Kandidat Urutan

| Kandidat Urutan | Penilaian Teknis | Keputusan |
| --- | --- | :---: |
| **Kandidat A — Dashboard-First** (`Dashboard → Expenses → Settlements → Chores → Reports`) | Memaksa Dashboard dibangun di atas data kosong/mock lalu di-refactor 3 kali saat modul sumber data hadir. Melanggar prinsip *no mock backend*. | **DITOLAK** |
| **Kandidat B — Chores-First** (`Chores → Expenses → Settlements → Governance → Dashboard/Reports`) | Chores justru memiliki satu-satunya gap privilege DB yang memengaruhi UX (`DB-GAP-02`: `UPDATE chore_assignments` dicabut di `00007`), sehingga menunda keputusan migrasi atau memaksa UX delete+create sejak awal. Selain itu menunda validasi domain paling berisiko (**Financial Ledger**). | **DITOLAK** |
| **Kandidat C — Ledger-Core-First / Bottom-Up Dependency** (`3A Expenses → 3B Settlements → 3C Governance → 3D Chores → 3E Dashboard & Reports`) | Setiap subphase hanya bergantung pada subphase sebelumnya yang sudah *verified* dengan data nyata. Risiko finansial tertinggi (presisi split, Conditional Blocking, advisory lock, reversal) divalidasi di awal; perubahan `timezone` & *ex-member* diuji dengan saldo nyata sebelum Chores & Reports; `recharts` baru dipasang sekali di 3E. | **DIREKOMENDASIKAN** |

### 3.2 Rincian Cakupan Bertahap (3A → 3E)

1. **Phase 3A — Shared Expenses & Automatic Bill Split:** Primitif UI dasar Phase 3 (`Textarea`, `Dialog`, `ConfirmDialog`, `Tabs`, `StatusAlert`), perluasan wrapper RPC #7–#9, modul `src/features/expenses/`, rute daftar/tambah/detail/revisi/void, perluasan `ALLOWED_HOUSEHOLD_SUBPATHS` (`"/expenses"`), serta unit + integration + browser tests.
2. **Phase 3B — Ledger, Debt Simplification & Settlements:** Wrapper RPC #10–#14, modul `src/features/settlements/`, halaman `/h/[householdId]/settlements` (Saldo Terkonfirmasi vs Reservasi Pending, saran Min-Cash-Flow, info pembayaran termask via RPC #5, Catat Bayar, Konfirmasi, Batalkan, Reversal, Pengingat 24 jam & Eskalasi Admin > 72 jam), pengujian lintas-modul 3A↔3B (`PENDING_SETTLEMENT_CONFLICT`, overpayment pasca-amend, reversal), serta **uji konkurensi 2 proses OS**.
3. **Phase 3C — Household Governance Completion:** Wrapper RPC #3–#4, halaman `/h/[householdId]/settings` (update nama/deskripsi/alamat/IANA timezone khusus admin dengan peringatan dampak pelaporan), tombol ubah role & nonaktifkan/keluar di `/h/[householdId]/members` (teruji terhadap saldo non-nol dan pending settlement nyata dari 3A–3B), **0 migrasi DB wajib**.
4. **Phase 3D — Chore Scheduler:** Helper domain konversi timezone ke `due_at`, modul `src/features/chores/`, rute `/h/[householdId]/chores` (3 tab: `Mendatang & Terlambat`, `Riwayat Selesai`, `Master Tugas` khusus admin), verifikasi *ex-member skip-reschedule* (`LOW-02`) memanfaatkan hasil 3C. Titik keputusan eksplisit untuk `DB-GAP-02` (RPC reassign/reschedule vs alur delete+create).
5. **Phase 3E — Dashboard, Monthly Financial Report & Hardening:** Pemasangan exact-pinned `recharts` (1 kali di akhir), pure calculator rekonsiliasi Laporan Bulanan di `src/domain/`, modul `dashboard/` & `reports/`, upgrade `/h/[householdId]` menjadi Dashboard penuh, rute `/h/[householdId]/reports` (Bagian A/B/C), penanganan `max_rows = 1000` (`DB-GAP-04`), audit 4 state UI + responsivitas `375px`/`1440px` + E2E browser penuh + `npm audit` + secret scan.

### 3.3 Rekomendasi Subphase Pertama: **Phase 3A — Shared Expenses & Automatic Bill Split**

Alasan teknis:
1. **Nol dependensi hulu selain Phase 2E:** hanya membutuhkan konteks URL terverifikasi dan daftar anggota aktif (`household_members` + `profiles`).
2. **Skema & RPC sudah *live* dan teruji runtime:** tabel `expenses`/`expense_shares` dan RPC #7–#9 telah terpasang dan lulus suite `phase1-rls-and-rpc.integration.test.ts` (termasuk `AUD-TEST-03`).
3. **Domain engine sudah identik dengan database:** `src/domain/split-calculator.ts` menggunakan `bigint` & Hamilton Largest Remainder dengan tie-breaker ASCII `userId ASC`, identik dengan `private.insert_validated_expense_shares` (`COLLATE "C" ASC`) pada `00007`.
4. **Memvalidasi arsitektur mutasi finansial sejak awal:** pola `MoneyString` ↔ `bigint` Server Actions, error scrubbing `map*DbError`, isolasi state form lintas household, dan perluasan `ALLOWED_HOUSEHOLD_SUBPATHS` akan dipakai ulang langsung oleh 3B–3E.
5. **Menghasilkan fakta buku besar nyata:** tanpa pengeluaran `'active'` yang nyata dari 3A, modul Settlements (3B), validasi saldo `0` pada Member Lifecycle (3C), dan Laporan Bulanan (3E) tidak dapat diverifikasi secara *end-to-end* tanpa fixture buatan.

---

## 4. Evaluasi Kecukupan Skema Database (Tanpa Membuat Migration)

Skema `00001`–`00010` **cukup secara fungsional untuk memulai Phase 3A–3C tanpa migrasi wajib**, namun audit terhadap fungsi SQL *live* menemukan **4 gap / kandidat perbaikan** dan **1 catatan perilaku penting**. **Tidak ada migration file yang dibuat pada tahap ini.**

| ID | Tingkat | Modul Terdampak | Temuan Faktual di Database Live | Opsi Mitigasi Zero-Migration | Opsi Perbaikan Jika Migrasi `00011` Disetujui |
| --- | :---: | --- | --- | --- | --- |
| **`DB-GAP-01`** | **HIGH** | **3A Expenses** | `public.create_expense_with_shares` **tidak memiliki `p_idempotency_key`** dan `public.expenses` tidak punya tabel/constraint idempotency lintas-instance (berbeda dengan `create_household_with_admin` di `00009` dan `record_settlement` di `00006`). *(Catatan: `amend_expense_with_shares` sudah aman via `amends_expense_id UNIQUE`, dan `void_expense` aman via cek `status = 'active'`.)* | UI button `disabled` saat pending + peringatan agar tidak submit ulang sebelum refresh daftar pengeluaran. **Tidak menjamin** deduplikasi saat timeout jaringan pasca-commit atau double-submit lintas instance serverless Vercel. | Tambahkan `private.expense_creation_idempotency` (pola `00009`, RLS default-deny, PK `(user_id, idempotency_key)`, payload fingerprint SHA-256) dan upgrade `create_expense_with_shares` dengan `p_idempotency_key UUID DEFAULT NULL` (drop signature 9-arg lama agar bebas overload ambiguity PostgREST). |
| **`DB-GAP-02`** | **MEDIUM** | **3D Chores** | `00007` mencabut penuh hak `UPDATE` pada `public.chore_assignments` (`authenticated=ard/postgres`) dan mengunci `assigned_to`, `scheduled_date`, `due_at` di `trg_chore_assignments_guard` untuk menutup `HIGH-01`. Akibatnya, Admin **tidak dapat mengubah penanggung jawab/deadline tugas `pending` secara *in-place*** sebagaimana tertulis di [PRODUCT_SPEC.md](./PRODUCT_SPEC.md) §3 & `FR-CHORE-02`. | Admin menghapus jadwal `pending` (`DELETE`) lalu membuat penugasan baru (`INSERT`). Non-atomik; harus dijelaskan secara jujur di UX dan hanya berlaku untuk `status = 'pending'`. | Tambahkan RPC `SECURITY DEFINER` khusus admin `public.reassign_or_reschedule_chore_assignment(p_assignment_id, p_assigned_to, p_scheduled_date, p_due_at)` dengan validasi member aktif + penyesuaian guard trigger hanya untuk konteks RPC aman, **tanpa membuka kembali direct `UPDATE` (`HIGH-01` tetap tertutup)**. |
| **`DB-GAP-03`** | **MEDIUM** | **3B Settlements** | Pada `reverse_completed_settlement` ([`00007:1109, 1130`](../supabase/migrations/00007_phase1_audit_hardening.sql#L1109-L1131)), `v_reason` divalidasi `<= 500` karakter lalu disimpan ke `settlements.notes` sebagai `'Reversal: ' \|\| v_reason` (hingga **`510` karakter**). Constraint `settlements_notes_check` membatasi `char_length(notes) <= 500`, sehingga alasan `491..500` karakter gagal dengan SQLSTATE `23514`. | **Wajib di 3B:** batasi `reversalReason` pada Zod schema & `maxLength` UI menjadi **`490` karakter**. | Ubah menjadi `pg_catalog.left('Reversal: ' \|\| v_reason, 500)` agar aman hingga 500 karakter jika dipanggil langsung via PostgREST. |
| **`DB-GAP-04`** | **MEDIUM** | **3E Reports** | [`supabase/config.toml`](../supabase/config.toml) menetapkan `max_rows = 1000`. Jika satu household memiliki `> 1000` baris `expense_shares` historis, query raw client/server untuk menghitung `opening_balance` di Laporan Bulanan akan terpotong diam-diam dan mematahkan invariant `SUM(opening_balance) === 0n`. | *Paginated fetch* `.range(from, to)` di `reports/queries.ts` disertai runtime assertion `SUM(opening) === 0n` & `SUM(closing) === 0n` (fail-closed bila tidak seimbang). | Tambahkan RPC read-only `STABLE` `public.get_monthly_financial_report(p_household_id uuid, p_year_month text)` yang melakukan agregasi `BIGINT` di PostgreSQL (`SECURITY INVOKER` / RLS-safe). |
| **`DB-NOTE-05`** | **INFO** | **3A Expenses & 3D Chores** | (1) `amend_expense_with_shares` menetapkan `created_by = v_uid` pada versi `v+1`, sehingga bila Admin merevisi pengeluaran Member, hak amend/void versi baru berpindah ke Admin (Member tidak lagi pemilik `v2`). (2) FK `chore_assignments_chore_household_fk` memakai `ON DELETE CASCADE`, sehingga menghapus master tugas turut menghapus riwayat piket selesai. | (1) Tampilkan pembuat versi pada riwayat revisi di UI detail pengeluaran. (2) Di UI Chores, jadikan **Nonaktifkan (`is_active = false`)** sebagai aksi utama; `DELETE` master hanya lewat dialog peringatan keras bahwa riwayat ikut terhapus. | Tidak memerlukan migrasi bila perilaku bisnis ini disetujui. |

> **Rekomendasi Konsolidasi:** Apabila pengguna menyetujui perbaikan DB, gabungkan kandidat yang dipilih ke dalam **maksimal 1 migrasi maju non-destruktif** `supabase/migrations/00011_phase3_business_module_enhancements.sql` (tanpa pernah menyentuh `00001`–`00010`), dilengkapi uji katalog, advisors, regenerasi `src/types/database.types.ts`, dan regresi penuh.

---

## 5. Arsitektur Server/Client & Struktur File

Mengikuti pola **Layered Modular Monolith** yang telah terbukti di Phase 2B–2E ([SYSTEM_ARCHITECTURE.md](./SYSTEM_ARCHITECTURE.md)):

### 5.1 Struktur Modul per Fitur

```text
src/
├── components/
│   ├── ui/
│   │   ├── textarea.tsx             # Baru (Phase 3A)
│   │   ├── dialog.tsx               # Baru (Phase 3A): Escape, backdrop, ARIA
│   │   ├── confirm-dialog.tsx       # Baru (Phase 3A): void, cancel, reverse, leave
│   │   ├── tabs.tsx                 # Baru (Phase 3A/3D): tab filter & chores
│   │   └── status-alert.tsx         # Baru (Phase 3A): alert generik modul bisnis
├── domain/
│   ├── report-reconciliation.ts     # Baru (Phase 3E): Bagian A/B/C + SUM=0n check
│   └── date.ts                      # Perluasan (3D/3E): due_at tz, lastNMonths, shiftMonth
├── lib/supabase/
│   └── rpc.ts                       # Perluasan bertahap: +10 typed RPC wrappers
├── features/
│   ├── expenses/                    # Phase 3A (jangan ubah split-preview-workbench.tsx)
│   │   ├── constants.ts
│   │   ├── schemas.ts               # Browser-safe Zod 4 schemas
│   │   ├── errors.ts                # ExpenseLoadError, mapExpenseDbError, scoped state
│   │   ├── queries.ts               # RSC readers (memanggil getVerifiedHouseholdContext)
│   │   ├── service.ts               # Server-only TANPA "use server"
│   │   ├── actions.ts               # "use server" thin entry points
│   │   └── components/              # ExpenseForm, ExpenseFilters, Amend/Void dialogs
│   ├── settlements/                 # Phase 3B (pola file identik)
│   ├── households/                  # Phase 3C: tambah settings & member lifecycle actions
│   ├── chores/                      # Phase 3D (pola file identik)
│   ├── dashboard/                   # Phase 3E: queries + components (incl. Recharts client)
│   └── reports/                     # Phase 3E: queries + components (incl. Recharts client)
└── app/(dashboard)/h/[householdId]/
    ├── page.tsx                     # Upgrade di 3E menjadi Dashboard utama
    ├── expenses/
    │   ├── page.tsx                 # 3A (+ loading.tsx, error.tsx)
    │   ├── new/page.tsx             # 3A (+ loading.tsx, error.tsx)
    │   └── [expenseId]/page.tsx     # 3A (+ loading.tsx, error.tsx)
    ├── settlements/page.tsx         # 3B (+ loading.tsx, error.tsx)
    ├── settings/page.tsx            # 3C (+ loading.tsx, error.tsx)
    ├── chores/page.tsx              # 3D (+ loading.tsx, error.tsx)
    └── reports/page.tsx             # 3E (+ loading.tsx, error.tsx)
```

### 5.2 Kontrak Wrapper RPC Baru (`src/lib/supabase/rpc.ts`)

Seluruh wrapper baru wajib menggunakan `dbIntToBigInt`, `bigintToRpcNumber`, dan `serializeSharesForExpenseRpc` agar tidak ada `number` floating-point bocor ke domain:

- **3A:** `rpcCreateExpenseWithShares`, `rpcAmendExpenseWithShares`, `rpcVoidExpense`
- **3B:** `rpcRecordSettlement`, `rpcConfirmSettlement`, `rpcCancelPendingSettlement`, `rpcReverseCompletedSettlement`, `rpcRemindOrEscalatePendingSettlement`
- **3C:** `rpcUpdateHouseholdMemberRole`, `rpcDeactivateOrLeaveMember`

### 5.3 Evolusi Shell Navigasi & Sanitasi Subpath

- **Pendaftaran bertahap `ALLOWED_HOUSEHOLD_SUBPATHS`** di [`src/features/households/constants.ts`](../src/features/households/constants.ts) — jangan mendaftarkan rute yang belum diimplementasikan:
  - Awal (2E): `["", "/members"]`
  - Setelah 3A: tambah `"/expenses"` *(semua subrute `/h/[id]/expenses/new` dan `/h/[id]/expenses/[expenseId]` **wajib disanitasi menjadi `"/expenses"`** saat switch household agar UUID pengeluaran kos lama tidak pernah terbawa ke kos tujuan!)*
  - Setelah 3B: tambah `"/settlements"`
  - Setelah 3C: tambah `"/settings"` *(bila user di kos tujuan bukan `admin`, tampilkan state akses ditolak yang ramah atau arahkan ke `/h/[targetId]`)*
  - Setelah 3D: tambah `"/chores"`
  - Setelah 3E: tambah `"/reports"`
- **Konvensi URL Dashboard:** Jadikan `/h/[householdId]` sebagai Dashboard utama (selaras dengan redirect Phase 2E `/dashboard -> /h/[householdId]`). Tidak perlu rute duplikat terpisah `/h/[householdId]/dashboard`.
- **Isolasi Recharts (3E):** Komponen grafik wajib `"use client"`, menerima props `{ label: string; moneyStr: MoneyString; chartValue: number }[]`. `chartValue` hanya dipakai untuk koordinat batang/garis visual; **tooltip dan label nilai wajib merender `formatRupiah(moneyStr)`**.

---

## 6. Alur Data dan Transaksi

```mermaid
sequenceDiagram
    actor U as "Pengguna (Browser)"
    participant UI as "Client Form / Dialog"
    participant SA as "Server Action ('use server')"
    participant SVC as "Feature Service (Server-Only)"
    participant DOM as "Domain Engine (bigint)"
    participant DB as "PostgreSQL (Lock + RLS + RPC)"

    U->>UI: "Isi form & preview real-time (bigint)"
    UI->>SA: "Submit FormData (householdId + payload + idempotencyKey)"
    SA->>DB: "supabase.auth.getUser()"
    SA->>SA: "Zod 4 safeParse (abaikan field sistem)"
    SA->>SVC: "Panggil execute*(supabase, user.id, parsed)"
    SVC->>DOM: "Hitung ulang share / validasi tanggal / cek invariant"
    SVC->>DB: "Panggil typed RPC (JWT user)"
    DB->>DB: "Advisory lock 202601 -> Authz -> Recalc -> Conditional Blocking -> Audit Log"
    DB-->>SVC: "Hasil atomik atau domain exception"
    SVC-->>SA: "Mapped result (error scrubbing)"
    SA->>SA: "revalidatePath(...) tanpa try/catch di sekitar redirect()"
    SA-->>U: "Return scoped state atau redirect()"
```

| Alur | Alur Baca (RSC) | Alur Tulis & Transaksi Atomik |
| --- | --- | --- |
| **Expenses (3A)** | Daftar: query `expenses` (default `status='active'`, filter `YYYY-MM`, kategori, `paid_by`, search judul) + map nama anggota. Detail: query `expense` + seluruh `expense_shares` + rantai `root_expense_id` (`ORDER BY version DESC`) + `audit_logs` entity. | **Create:** live preview `bigint` → server `calculateExpenseShares` → `rpcCreateExpenseWithShares` (lock + validasi Hamilton SQL + Conditional Blocking). **Amend:** prefill versi `active` + wajib `amendReason` → `rpcAmendExpenseWithShares` (insert `v+1`, insert shares, supersede lama, Conditional Blocking) → redirect ke `newExpenseId`. **Void:** `ConfirmDialog` + wajib `voidReason` → `rpcVoidExpense`. |
| **Settlements (3B)** | Paralel `Promise.all`: `queryHouseholdMemberBalances`, `rpcGetHouseholdMemberDirectory` (untuk `payment_info` termask), dan `settlements` (`ORDER BY created_at DESC`). Jalankan `simplifyDebts()` di server atas **`projectedBalance` seluruh anggota** (termasuk mantan anggota bila ada saldo sisa — lihat `LEDGER-RISK-02`). | **Record:** client menyimpan `idempotencyKey` selama payload tidak berubah (rotasi ke `crypto.randomUUID()` bila payload berubah/sukses). `payer` → `pending`; `payee` → `completed`. **Confirm / Cancel / Reverse:** dialog konfirmasi (`reverse` wajib alasan maks. `490` char + `idempotencyKey`). **Remind / Escalate:** tombol remind tampil bila `canSendSettlementReminder`; badge *"Perlu Ditindaklanjuti"* bila `isPendingSettlementStale` (`> 72` jam). |
| **Governance (3C)** | `/settings`: `getVerifiedHouseholdContext` (admin check). `/members`: `rpcGetHouseholdMemberDirectory` + `queryHouseholdMemberBalances` (tampilkan indikator apakah anggota punya saldo/pending `≠ 0`). | **Settings:** admin direct `UPDATE households` (`trg_households_guard` ambil ledger lock saat timezone berubah + `trg_households_audit`). **Role:** `rpcUpdateHouseholdMemberRole` (guard admin terakhir). **Deactivate/Leave:** `ConfirmDialog` → `rpcDeactivateOrLeaveMember` (bila self-leave berhasil, redirect ke `/onboarding`). |
| **Chores (3D)** | Tab `Mendatang & Terlambat` (`status='pending'`, badge `Terlambat` jika `due_at < now()`), `Riwayat Selesai` (`status='completed'`, filter periode & assignee), `Master Tugas` (`chores`, khusus admin). | **Master CRUD:** admin `INSERT`/`UPDATE` (`is_active` toggle diutamakan) pada `chores`. **Schedule:** admin `INSERT` `chore_assignments` (unique `(chore_id, scheduled_date)`). **Complete:** `rpcCompleteChoreAndScheduleNext` (assignee/admin; otomatis jadwalkan siklus berikutnya jika aktif & assignee masih `active`). |
| **Dashboard & Reports (3E)** | **Dashboard:** 4 KPI (bulan berjalan vs lalu di `households.timezone`), ringkasan Min-Cash-Flow, saldo anggota, 5 piket terdekat, tren 6 bulan, 10 aktivitas terbaru (gabungan `audit_logs` + completed `chore_assignments`). **Reports:** pemilih `YYYY-MM`, paginated fetch / RPC agregasi, kalkulasi Bagian A (`expense_date`), Bagian B (`payment_date`), Bagian C (`opening + delta = closing`). | Read-only agregasi + quick check-off piket pada widget Dashboard melalui `completeChoreAction` (dipakai ulang dari `src/features/chores/actions.ts`). |

---

## 7. RLS dan Otorisasi (3-Layer Defense-in-Depth)

1. **Lapisan 1 — Middleware & Layout Boundary:** `/h` sudah berada di `PROTECTED_PATH_PREFIXES` ([`src/features/auth/constants.ts`](../src/features/auth/constants.ts)); `HouseholdLayout` memanggil `getVerifiedHouseholdShellData(householdId)` sebelum Suspense boundary sehingga tamu/foreign/ex-member/UUID invalid mendapat **HTTP `307` murni**.
2. **Lapisan 2 — Page & Server Action Independensi:** Setiap `page.tsx` baru tetap memanggil mandiri `getVerifiedHouseholdContext(householdId)` (mempertahankan keputusan `AUD-2E-02` untuk keamanan partial RSC navigation). Setiap Server Action:
   - Memanggil `supabase.auth.getUser()` (bukan `getSession()` dan tidak pernah `user_metadata`).
   - Memvalidasi `householdId` eksplisit dari parameter/FormData (`z.uuid()`), **tidak pernah** dari `profile_sensitive_details.active_household_id`.
   - Memeriksa role/kepemilikan sebelum memanggil RPC atau mutasi tabel.
3. **Lapisan 3 — PostgreSQL RLS, Grants & RPC Hardening:** RLS `TO authenticated`, `REVOKE` direct write tabel finansial, `SECURITY DEFINER` RPCs dengan `SET search_path = ''`, identitas aktor murni dari `(SELECT auth.uid())`, serta composite FK `household_id`.

### Matriks Otorisasi Aksi Bisnis

| Aksi | Admin Aktif | Member Aktif | Foreign / Ex-Member / Guest |
| --- | :---: | :---: | :---: |
| Buat pengeluaran (`create_expense_with_shares`) | Ya | Ya | Ditolak |
| Revisi / Void pengeluaran milik sendiri | Ya | Ya | Ditolak |
| Revisi / Void pengeluaran anggota lain | Ya | Tidak | Ditolak |
| Catat settlement (`payer` / `payee` = diri sendiri) | Ya | Ya | Ditolak |
| Catat settlement pihak ketiga | Tidak | Tidak | Ditolak |
| Konfirmasi / Reverse settlement | Ya | Hanya `payee` | Ditolak |
| Batalkan settlement `pending` | Ya (alasan wajib) | `payer` (opsional) / `payee` (alasan wajib) | Ditolak |
| Remind (`24h` cooldown) / Escalate | Ya (jika `payer`/`payee`) | Remind: `payer`; Escalate: `payer`/`payee` | Ditolak |
| Ubah info/timezone kos & role anggota | Ya | Tidak | Ditolak |
| Nonaktifkan anggota lain | Ya (saldo & pending `0`) | Tidak | Ditolak |
| Keluar sendiri (*self-leave*) | Ya (bukan admin terakhir, saldo & pending `0`) | Ya (saldo & pending `0`) | Ditolak |
| CRUD master tugas & jadwalkan piket | Ya | Tidak | Ditolak |
| Tandai tugas piket selesai | Ya | Hanya `assigned_to` | Ditolak |
| Lihat `phone` / `payment_info` rekan | Via RPC #5 (termask) | Via RPC #5 (termask) | Ditolak (`FORBIDDEN_NOT_MEMBER`) |

*(Catatan privasi: `payment_info` di halaman Settlements wajib diambil via `get_household_member_directory`, tidak pernah query langsung ke `profile_sensitive_details` milik orang lain.)*

---

## 8. Validasi Input (Zod 4 + Domain Engine + PostgreSQL)

Setiap input melewati **3 lapis validasi**: feedback instan di client → Zod 4 + `src/domain/` di Server Action → `CHECK`/trigger/RPC di PostgreSQL.

| Field / Parameter | Aturan Validasi Wajib |
| --- | --- |
| `householdId`, `expenseId`, `settlementId`, `choreId`, `assignmentId`, `paidBy`, `payerId`, `payeeId`, `assignedTo`, `idempotencyKey` | `z.uuid()` (field identitas aktor/role/status kiriman browser **selalu diabaikan**). |
| Nominal transaksi (`amount`) | Input teks (`125000`, `125.000`, `Rp 125.000`) → `parseUserRupiahInput` → `MoneyString` kanonis `^[1-9][0-9]{0,7}$`, wajib `1n <= amount <= 50_000_000n`. Tolak desimal, negatif, nol, `NaN`. |
| Nominal porsi (`share_amount`) | `parseUserRupiahInput(..., { allowZero: true })` → `0n <= share <= 50_000_000n`; `SUM === amount` tepat `Rp 1`. |
| Persentase (`percentage`) | `parsePercentToBps` (mendukung `.` atau `,`, maks. 2 digit desimal, **tanpa `parseFloat`**) → integer `0..10000` bps; `SUM === 10000n`. |
| Judul pengeluaran / tugas | Trim: pengeluaran `2..150` char; master chore `2..120` char. |
| Catatan (`notes`) / deskripsi | Opsional, trim, null jika kosong; `expenses.notes <= 1000`, `settlements.notes <= 500`, `chores.description <= 500`, `chore_assignments.notes <= 500`. |
| Tanggal akuntansi (`expense_date`, `payment_date`) | Format `YYYY-MM-DD` valid kalender (termasuk tahun kabisat), `<= today_in_household_tz + 1 day`. |
| Alasan wajib (`amend_reason`, `void_reason`, `cancel_reason` [payee/admin], `escalation_note`) | Trim **`3..500`** karakter. |
| **`reversal_reason`** (`DB-GAP-03`) | Trim **`3..490`** karakter (karena prefix `'Reversal: '` menambah 10 char pada `settlements.notes <= 500`). |
| `households` settings (`name`, `address`, `description`, `timezone`) | Mengikuti constraint `households`: `name 2..100`, `address <= 300`, `description <= 500`, `timezone` wajib IANA valid. |
| `chore_assignments.due_at` | `scheduled_date` valid `YYYY-MM-DD` + jam lokal valid `HH:mm` → dikonversi ke UTC ISO memakai `households.timezone`. |

---

## 9. Error Handling & Error Scrubbing

Mengikuti konvensi Phase 2B–2E:
- Setiap modul memiliki `*LoadError` (untuk query RSC → ditangkap `error.tsx`) dan `map*DbError` (untuk Server Actions).
- Seluruh SQLSTATE, nama tabel/kolom/constraint, token, dan stack trace **dilarang** ditampilkan kepada pengguna.
- **`try/catch` di Server Action hanya membungkus pemanggilan service/DB — tidak pernah membungkus `redirect()`** (pelajaran `AUD-2E-04`).

| Kode Exception DB / SQLSTATE | Pesan Bahasa Indonesia Ramah Pengguna | Aksi UX Tambahan |
| --- | --- | --- |
| `PENDING_SETTLEMENT_CONFLICT` | Perubahan tidak dapat disimpan karena ada pembayaran menunggu konfirmasi yang akan melebihi saldo baru. | Tampilkan tautan langsung ke **`/h/[householdId]/settlements#pending`**. |
| `INSUFFICIENT_SETTLEABLE_BALANCE` | Nominal melebihi sisa utang atau piutang yang tersedia saat ini. Saldo mungkin baru berubah. | Tombol muat ulang saldo terbaru. |
| `SHARE_CALCULATION_MISMATCH` / `SHARE_SUM_MISMATCH` | Total atau pembagian porsi tidak cocok dengan nominal pengeluaran (harus selisih Rp 0). | Sorot bagian pembagian tagihan. |
| `PERCENTAGE_SUM_INVALID` / `PERCENTAGE_OUT_OF_RANGE` | Total persentase harus tepat 100,00% dan tiap porsi berada di rentang 0–100%. | Inline field error. |
| `DUPLICATE_SHARE_PARTICIPANT` / `INVALID_SHARE_PARTICIPANT` / `INVALID_PAID_BY_MEMBER` | Pastikan pembayar dan seluruh peserta adalah anggota aktif yang berbeda. | Segarkan daftar anggota aktif. |
| `AMOUNT_OUT_OF_RANGE` | Nominal harus berada di antara Rp 1 dan Rp 50.000.000. | Inline field error. |
| `ACCOUNTING_DATE_TOO_FAR_IN_FUTURE` | Tanggal transaksi tidak boleh melewati besok menurut zona waktu kelompok kos. | Inline field error. |
| `EXPENSE_NOT_ACTIVE` | Pengeluaran ini sudah direvisi atau dibatalkan oleh pembaruan lain. | Tautan muat ulang detail terbaru. |
| `FORBIDDEN_NOT_OWNER_OR_ADMIN` / `FORBIDDEN_NOT_ADMIN` / `FORBIDDEN_ACTOR` | Anda tidak memiliki izin untuk melakukan tindakan ini pada kelompok kos tersebut. | Sembunyikan aksi tidak berizin di UI. |
| `SETTLEMENT_NOT_PENDING` / `SETTLEMENT_NOT_REVERSIBLE` / `SETTLEMENT_ALREADY_REVERSED` | Status pembayaran sudah berubah dan tidak dapat diproses ulang. | Muat ulang daftar settlement. |
| `REMIND_RATE_LIMITED` | Pengingat hanya dapat dikirim maksimal 1 kali setiap 24 jam. | Tampilkan waktu kirim berikutnya. |
| `IDEMPOTENCY_KEY_CONFLICT` | Permintaan bentrok dengan pengiriman sebelumnya yang memiliki rincian berbeda. | Rotasi `idempotencyKey` di client agar pengguna bisa mencoba ulang bersih. |
| `REASON_REQUIRED` | Alasan wajib diisi minimal 3 karakter. | Fokuskan input alasan. |
| `NON_ZERO_BALANCE_OR_PENDING` | Anggota belum dapat keluar atau dinonaktifkan karena masih memiliki saldo atau pembayaran pending. | Tautan ke `/h/[householdId]/settlements`. |
| `LAST_ADMIN_CANNOT_LEAVE_OR_DEMOTE` | Admin terakhir tidak dapat keluar atau diturunkan perannya sebelum mengangkat Admin lain. | Panduan promosi anggota lain. |
| `CHORE_ALREADY_COMPLETED` / `ASSIGNEE_NOT_ACTIVE_MEMBER` | Tugas sudah diselesaikan atau anggota yang dipilih sudah tidak aktif. | Muat ulang daftar jadwal piket. |
| `INVALID_TIMEZONE` | Zona waktu yang dipilih tidak dikenali. | Pilih dari opsi IANA yang tersedia. |
| `23505` (chore unique cycle) | Jadwal tugas ini sudah ada pada tanggal tersebut. | Inline alert pada form jadwal. |
| `23514` / `42501` / `57014` | `23514`: Data di luar batas yang diizinkan. `42501`: Akses ditolak. `57014`: Server sibuk / batas waktu koneksi tercapai — coba beberapa saat lagi. | Pertahankan `idempotencyKey` untuk retry aman pada `57014`. |

---

## 10. Cache, Revalidation & Client State Isolation

- **Dynamic Rendering:** Seluruh rute `/h/[householdId]/*` tetap dinamis melalui pemanggilan `cookies()` dan pewarisan `export const dynamic = "force-dynamic"` dari [`layout.tsx`](../src/app/(dashboard)/h/%5BhouseholdId%5D/layout.tsx). Tidak menggunakan `unstable_cache`, SWR, React Query, maupun store global. `next.config.ts` mempertahankan default Next.js 15 (`staleTimes.dynamic = 0`).
- **Matriks `revalidatePath` per Mutasi:**

| Mutasi | Path yang Direvalidasi |
| --- | --- |
| Expense Create / Amend / Void | `buildHouseholdPath(householdId)` (`"layout"`), plus eksplisit `/expenses`, `/settlements`, `/reports`, `/members` (saldo memengaruhi status keluar). |
| Settlement Record / Confirm / Cancel / Reverse / Remind / Escalate | `/h/[id]`, `/h/[id]/settlements`, `/h/[id]/reports`, `/h/[id]/members`. |
| Household Settings Update | `buildHouseholdPath(householdId)` (`"layout"`), `/onboarding`, `/dashboard` *(nama/timezone berubah di switcher)*. |
| Member Role / Deactivate / Leave | `buildHouseholdPath(householdId)` (`"layout"`), `/h/[id]/members`, `/onboarding`, `/dashboard` *(bila self-leave: redirect `/onboarding`)*. |
| Chore CRUD / Assign / Complete | `/h/[id]`, `/h/[id]/chores`. |

- **Isolasi Client State Lintas Household (`AUD-2E-05`):**
  - Pertahankan `<main key={currentHousehold.id}>` pada `HouseholdLayout`.
  - Pasang `key={householdId}` (atau `${householdId}:${entityId}`) pada seluruh form/dialog stateful baru (Expense form, Amend/Void dialog, Record/Confirm/Cancel/Reverse/Remind/Escalate settlement dialogs, Settings form, Chore forms).
  - Gunakan helper `resolveScoped*State(state, householdId)` pada setiap `useActionState` sehingga draft, error, maupun pesan sukses tidak pernah terbawa ketika pengguna berpindah household melalui `HouseholdSwitcher`.

---

## 11. Responsive UI & Design System Compliance

Mengacu penuh pada design tokens di [`src/app/globals.css`](../src/app/globals.css) dan [PRODUCT_SPEC.md](./PRODUCT_SPEC.md) §6:

- **Palette & Tipografi:** Forest Green (`#1B4332`), Cream Canvas (`#FAF9F5`), Surface (`#FFFFFF`), Muted (`#F4F2EC`), Border (`#E6E4DD`), Muted Sage (`#74A892`), serta semantic status `success`/`warning`/`danger`. Font `Plus Jakarta Sans`. **Wajib** class `.tabular-money` (`font-variant-numeric: tabular-nums`) pada seluruh nominal Rupiah, saldo, tabel keuangan, dan tooltip grafik.
- **Responsive Layout (`375px` mobile s.d. `1440px+` desktop):**
  - Nol horizontal overflow pada semua rute.
  - Tabel finansial dirender sebagai **stacked card list** di `< md` dan **tabel rapi** di `>= md`.
  - Pelebaran container `<main>` dari `max-w-5xl` menjadi `max-w-6xl` atau `max-w-7xl` saat masuk Phase 3E untuk ruang tabel laporan & grafik Recharts.
- **Evolusi Navigasi:**
  - **Desktop Sidebar (`w-64`):** `Dashboard` (`/h/[id]`), `Pengeluaran`, `Tagihan & Saldo`, `Jadwal Piket`, `Laporan`, `Anggota`, `Pengaturan` *(tampil khusus `admin`)*.
  - **Mobile Bottom Nav (`< lg`, 5 tab):** `Dashboard`, `Pengeluaran`, `Saldo`, `Piket`, `Menu` *(membuka drawer/sheet ringkas berisi `Laporan`, `Anggota`, `Pengaturan` [admin], `Kelompok`, `Profil`)*.
- **Aksesibilitas:** Kontras WCAG AA `>= 4.5:1`, label `<Label htmlFor=...>` eksplisit, `aria-invalid` + `aria-describedby` untuk inline error, `aria-label` untuk tombol ikon, navigasi keyboard + `Escape` pada `Dialog`/`ConfirmDialog`, dan `role="alert"` pada error banner.

---

## 12. Standar Empty, Loading, dan Error States per Modul

| Rute | `loading.tsx` (Skeleton tanpa ID/nama kos) | `EmptyState` (ikon Lucide + copy + 1 CTA sesuai role) | `error.tsx` (tanpa detail SQL + fallback `/onboarding?mode=switch`) |
| --- | --- | --- | --- |
| `/h/[id]/expenses` | Skeleton filter bar + 5 baris kartu/tabel | Kosong: *"Belum ada pengeluaran"* + *"Catat Pengeluaran"*. Filter aktif: *"Tidak ada hasil sesuai filter"* + *"Reset Filter"*. | *"Coba Lagi"* (`reset()`) + *"Daftar Kelompok"*. |
| `/h/[id]/expenses/new` | Skeleton form 2 kolom + panel preview | Jika anggota aktif kosong (anomali): `<ErrorState>` dengan tautan `/members`. | *"Coba Lagi"* + *"Daftar Kelompok"*. |
| `/h/[id]/expenses/[expenseId]` | Skeleton header + grid rincian + riwayat versi | Jika tidak ditemukan / lintas kos: *404 / state ramah* + tautan kembali ke `/expenses`. | *"Coba Lagi"* + *"Daftar Kelompok"*. |
| `/h/[id]/settlements` | Skeleton 3 kartu saldo + panel pending + daftar saran | Saldo semua Rp 0: *"Semua tagihan impas!"* (tanpa tombol bayar). Pending kosong: info ringkas tanpa alarm. | *"Coba Lagi"* + *"Daftar Kelompok"*. |
| `/h/[id]/settings` | Skeleton form info & timezone | Non-admin: state *"Khusus Admin"* (bukan error teknis) + tautan ke ringkasan. | *"Coba Lagi"* + *"Daftar Kelompok"*. |
| `/h/[id]/chores` | Skeleton tab bar + 4 kartu tugas | Mendatang kosong: *"Tidak ada tugas menunggu"* (admin melihat CTA *"Buat Tugas"*). Riwayat kosong: copy ramah. | *"Coba Lagi"* + *"Daftar Kelompok"*. |
| `/h/[id]` (Dashboard, 3E) | Skeleton 4 KPI + 2 panel + chart box + list aktivitas | Household baru tanpa transaksi: onboarding checklist (*Undang Penghuni*, *Catat Pengeluaran Pertama*, *Buat Jadwal Piket*). | *"Coba Lagi"* + *"Daftar Kelompok"*. |
| `/h/[id]/reports` | Skeleton month picker + 3 KPI + 2 chart + tabel | Bulan tanpa aktivitas: tampilkan `Rp 0` untuk Bagian A & B dengan rekonsiliasi Opening = Closing tetap akurat. | *"Coba Lagi"* + *"Daftar Kelompok"*. |

---

## 13. Strategi Pengujian (4 Quality Gates)

Setiap subphase (3A–3E) **wajib** lulus 4 gerbang pengujian sebelum disetujui lanjut:

1. **Tier 1 — Unit Testing (`npm.cmd test`, Vitest):**
   - Domain extensions (3D/3E): konversi `due_at` timezone, `lastNMonths`, kalkulator rekonsiliasi Laporan Bulanan (`FIN-14` lintas bulan Desember → Januari, invariant `SUM = 0n`, bulan tanpa aktivitas).
   - Skema Zod & error mapper per modul (batas `Rp 1` & `Rp 50.000.000`, `reversal_reason` cap `490` char, scrubbing SQLSTATE/nama tabel/constraint).
   - Unit test untuk 10 typed RPC wrapper baru di `src/lib/supabase/rpc.ts`.
   - Service/Action unit test (mock Supabase, role guard, `revalidatePath`, `redirect` tidak tertangkap `try/catch`, scoped state isolation helpers, dan SSR isolation test ala `household-ui-isolation.test.ts`).
2. **Tier 2 — Live Integration & Concurrency Testing (`npm.cmd run test:integration` ke staging `rmczgjbaeozflinrbgrk`):**
   - Suite baru: `phase3a-expenses`, `phase3b-settlements`, `phase3c-governance`, `phase3d-chores`, `phase3e-dashboard-reports` + **regresi penuh seluruh 43 tes Phase 1–2E eksisting**.
   - Cakupan wajib matriks **`FIN-01..FIN-19`** dan **`SEC-01..SEC-18`**.
   - **Uji konkurensi multi-proses OS** (`child_process.spawn` worker `.mjs` terpisah ala Phase 2C/2D/2E):
     - **3A:** 2 proses OS paralel `amend_expense_with_shares` pada `expense_id` yang sama → tepat 1 sukses (`v2`), 1 ditolak (`EXPENSE_NOT_ACTIVE` / `amends_expense_id UNIQUE`).
     - **3B:** 2 proses OS paralel `record_settlement` (key berbeda) pada saldo sama → tepat 1 sukses, 1 `INSUFFICIENT_SETTLEABLE_BALANCE` (`FIN-11`/`SEC-16`).
     - **3B:** 2 proses OS paralel `create_expense_with_shares` vs `record_settlement` / `confirm_settlement` (`FIN-18`, `FIN-19`).
3. **Tier 3 — Build, Quality & Security Hygiene Gate:**
   - `npm.cmd run typecheck`, `npm.cmd run lint`, `npm.cmd run build` *(bersihkan `.next` jika terjadi cache dev basi seperti catatan Phase 2E)*, secret scan `.next/static` (nol `service_role`, nol `private.*`), dan `npm.cmd audit` (wajib `0` vulnerabilities — krusial setelah memasang `recharts` pada 3E).
4. **Tier 4 — Real Browser Verification (Antigravity Integrated Chromium):**
   - Pengujian pada production build `next start`:
     - Alur multi-akun nyata (Admin & Member) lintas modul: buat pengeluaran `equal`/`percentage`/`custom`, amend & cek versi, void, catat bayar `pending` → konfirmasi `completed` → cek saldo & Min-Cash-Flow, cancel/remind/escalate/reversal, ubah settings/role/leave, selesaikan piket berulang, verifikasi laporan bulanan.
     - Isolasi form & dua tab saat switching via `HouseholdSwitcher` (draft Expenses/Settlements/Chores ter-reset bersih antar household).
     - Audit responsivitas **`375×812`** dan **`1440×900`** tanpa horizontal overflow dan `0` console error.

---

## 14. Analisis Risiko Konsistensi Financial Ledger & Mitigasi

| ID | Risiko | Akar Penyebab Aktual (Hasil Audit) | Dampak | Mitigasi |
| --- | --- | --- | --- | --- |
| **`LEDGER-RISK-01`** | Pengeluaran duplikat akibat timeout jaringan / double-submit lintas instance | `create_expense_with_shares` belum punya `p_idempotency_key` (`DB-GAP-01`). | Saldo membengkak 2x lipat jika retry membuat baris kembar. | *Direkomendasikan:* migrasi `00011` menambah `private.expense_creation_idempotency`. *Fallback sementara:* disable UI saat pending + peringatan UX. |
| **`LEDGER-RISK-02`** | Crash `LEDGER_IMBALANCE` di `simplifyDebts()` saat mantan anggota memiliki saldo `≠ 0` | `household_member_balances` menyertakan anggota `inactive` (saldo bisa berubah pasca-void/reversal historis); memfilter hanya `active` melanggar `SUM === 0n`. | Halaman `/settlements` & Dashboard crash. | **Wajib:** selalu kirim **seluruh** baris saldo (`active` + `inactive`) ke `simplifyDebts()`, tandai mantan anggota secara visual di UI, dan tampilkan panduan penyelesaian untuk admin. |
| **`LEDGER-RISK-03`** | Dead-end UX saat `PENDING_SETTLEMENT_CONFLICT` | Conditional Blocking menolak create/amend/void/reversal yang melanggar reservasi `pending` tanpa membatalkan `pending`. | Pengguna bingung transaksi mana yang menghalangi. | Pre-check ringan + pesan error terstruktur yang menautkan langsung ke `/h/[householdId]/settlements#pending`. |
| **`LEDGER-RISK-04`** | Silent truncation `max_rows = 1000` pada Laporan Bulanan | `supabase/config.toml` membatasi response PostgREST 1.000 baris (`DB-GAP-04`). | `opening_balance` & `closing_balance` meleset diam-diam pada kos berumur panjang. | Paginated fetch `.range(from, to)` + assertion runtime `SUM(opening) === 0n` & `SUM(closing) === 0n` (atau RPC agregasi `00011`). |
| **`LEDGER-RISK-05`** | Error `23514` pada `reverse_completed_settlement` | `'Reversal: ' \|\| v_reason` bisa mencapai `510` char (`settlements_notes_check <= 500`, `DB-GAP-03`). | Reversal dengan alasan panjang gagal tanpa sebab jelas. | Zod cap & `maxLength={490}` pada form reversal di 3B (plus `left(..., 500)` bila `00011` disetujui). |
| **`LEDGER-RISK-06`** | Drift presisi moneter (`Number` / float / `JSON.stringify(bigint)`) | Kesalahan konversi nilai `BIGINT` dari PostgREST atau tooltip grafik. | Selisih `Rp 1` atau `TypeError` runtime. | Wajib `bigint`/`MoneyString`, `dbIntToBigInt`, `formatRupiah(moneyString)` di tooltip Recharts, dan kesamaan tie-breaker ASCII vs `COLLATE "C"`. |
| **`LEDGER-RISK-07`** | Stale `max_settleable` & lock timeout `8s` pada transaksi paralel | Advisory lock household + `lock_timeout = 8s` di role `authenticator`. | Submit kalah race gagal `INSUFFICIENT_SETTLEABLE_BALANCE` atau `57014`. | Pesan ramah + tombol refresh saldo; pertahankan `idempotencyKey` saat retry timeout `57014`, rotasi hanya saat payload berubah/sukses. |
| **`LEDGER-RISK-08`** | Perubahan `households.timezone` menggeser tanggal "hari ini" | `today_in_household_tz` bergantung pada `households.timezone`. | Validasi tanggal input & default periode laporan bergeser (data `DATE` historis tetap utuh). | `trg_households_guard` sudah mengambil ledger lock; tampilkan peringatan dampak eksplisit pada `/settings` sebelum simpan. |
| **`LEDGER-RISK-09`** | Perpindahan kepemilikan versi pasca-amend oleh Admin | `amend_expense_with_shares` mengisi `created_by = v_uid` pada `v+1` (`DB-NOTE-05`). | Member pembuat `v1` tidak bisa meng-amend/void `v2` setelah Admin merevisi. | Tampilkan pembuat setiap versi secara transparan di linimasa riwayat revisi `/expenses/[expenseId]`. |
| **`LEDGER-RISK-10`** | Kebocoran state form transaksi lintas household | Soft-navigation `HouseholdSwitcher` pada form stateful. | Salah target kos atau draft nominal terbawa. | `key={householdId}` + `resolveScoped*State` + verifikasi ulang `householdId` di Server Action & RLS/RPC. |

---

## 15. Keputusan yang Membutuhkan Persetujuan Sebelum Memulai Phase 3A

Sebelum menulis satu baris kode fitur maupun migrasi database, mohon konfirmasi 3 keputusan berikut:

1. **Persetujuan Urutan Subphase (`3A` → `3E`):** Setuju memulai dari **Phase 3A — Shared Expenses & Automatic Bill Split** diikuti `3B Settlements` → `3C Governance` → `3D Chores` → `3E Dashboard & Reports`?
2. **Keputusan Migrasi Database Opsional (`00011_phase3_business_module_enhancements.sql`):**
   - Apakah **`DB-GAP-01`** (`idempotency_key` pada `create_expense_with_shares`) disetujui untuk diterapkan sebelum/bersama Phase 3A?
   - Apakah **`DB-GAP-02`** (RPC admin `reassign_or_reschedule_chore_assignment`), **`DB-GAP-03`** (`left('Reversal: ' || v_reason, 500)`), dan **`DB-GAP-04`** (RPC agregasi `get_monthly_financial_report`) disetujui untuk digabung dalam 1 migrasi `00011`, atau memakai mitigasi aplikasi *zero-migration* terlebih dahulu?
3. **Konfirmasi Dependency `recharts` (Khusus Phase 3E):** Setuju menambah exact-pinned `recharts` saat memasuki Phase 3E? *(Phase 3A–3D tidak menambah dependency baru.)*

---

**Status Akhir: `READY FOR PHASE 3 REVIEW`**

*Perencanaan dan audit arsitektur selesai. Tidak ada kode aplikasi, berkas test, migrasi database, RLS, grants, policies, maupun RPC yang diubah. Menunggu persetujuan eksplisit pengguna sebelum memulai implementasi.*
