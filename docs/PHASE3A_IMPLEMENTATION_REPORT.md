# KosMate — Phase 3A Implementation Report
## Shared Expenses & Bill Split

**Tanggal Implementasi:** 2 Januari 2027  
**Target Proyek Supabase:** `kosmate` (`rmczgjbaeozflinrbgrk`, PostgreSQL `17.12.0.012`)  
**Prasyarat Gate:** [`docs/PHASE3A_DB_GAP_01_FINAL_VERIFICATION_REPORT.md`](./PHASE3A_DB_GAP_01_FINAL_VERIFICATION_REPORT.md) (**PASS**)  
**Status Akhir:** **`READY FOR PHASE 3A REVIEW`** *(STOP — Phase 3B belum dimulai)*

---

## 1. Ringkasan Fitur yang Diimplementasikan

Seluruh cakupan **Phase 3A — Shared Expenses & Bill Split** telah diimplementasikan secara *end-to-end* terhubung langsung ke database Supabase aktual (nol mock backend):

| Sub-Fitur | Rute / Modul | Status | Ringkasan |
| --- | --- | :---: | --- |
| **Expense List** | `/h/[householdId]/expenses` | **PASS** | Daftar pengeluaran ter-scope `household_id` dengan search judul, filter 8 kategori standar, filter pembayar, filter status lifecycle (`active_voided`, `active`, `voided`, `all`), filter rentang tanggal / periode `YYYY-MM`, pagination terbatas (`15`/halaman), tabel desktop + kartu mobile, loading skeleton, empty state (CTA tambah), dan error boundary. |
| **Expense Creation** | `/h/[householdId]/expenses/new` | **PASS** | Form pengeluaran bersama dengan `bigint` engine (`src/domain/`), 3 metode split (`equal`, `custom`, `percentage` Hamilton Largest Remainder Method), live split preview (nominal per peserta, total pembagian, selisih `Rp 0`), pencegahan double-submit, dan integrasi idempotency key 10 parameter (migrasi `00011`). |
| **Expense Detail** | `/h/[householdId]/expenses/[expenseId]` | **PASS** | Informasi lengkap (judul, kategori, nominal `tabular-nums`, payer, tanggal, metode split, catatan, rincian share tiap peserta, status lifecycle, banner `?created=1`/`?replayed=1`/`?amended=1`/`?voided=1`), riwayat versi (`root_expense_id`), dan tombol aksi Amend/Void khusus pemilik (`created_by`) atau `admin` aktif. |
| **Expense Amendment** | `/h/[householdId]/expenses/[expenseId]/edit` | **PASS** | Revisi via RPC `amend_expense_with_shares` (tanpa hard delete/UPDATE langsung); membuat versi baru aktif dan mempertahankan versi lama berstatus `superseded` dengan alasan perubahan wajib (`3–500` karakter) serta *Conditional Blocking* (`PENDING_SETTLEMENT_CONFLICT`). |
| **Expense Void** | Dialog pada `/h/[householdId]/expenses/[expenseId]` | **PASS** | Pembatalan non-destruktif via RPC `void_expense` dengan modal konfirmasi aksesibel (`role="dialog"`, `aria-modal="true"`, `Escape`), alasan wajib (`3–500` karakter), pembaruan saldo otomatis sesuai aturan buku besar, dan penanganan `PENDING_SETTLEMENT_CONFLICT`. |
| **Integrasi Navigasi & Switcher** | Sidebar, Bottom Nav, Landing, Switcher | **PASS** | Menambahkan tautan `Pengeluaran` pada sidebar desktop, bottom navigation mobile (`grid-cols-5`), dan ringkasan kos; memperbarui `sanitizeHouseholdSubpath` agar perpindahan household dari `/expenses/*` diarahkan aman ke `/h/[newId]/expenses`. |

---

## 2. Daftar File Baru & File yang Dimodifikasi

### 2.1 File Dimodifikasi
- [`src/lib/supabase/rpc.ts`](../src/lib/supabase/rpc.ts) — Menambahkan `rpcCreateExpenseWithShares` (10 parameter), `rpcAmendExpenseWithShares`, dan `rpcVoidExpense` beserta interface bertipe ketat.
- [`src/features/households/constants.ts`](../src/features/households/constants.ts) — Menambahkan `"/expenses"` pada `ALLOWED_HOUSEHOLD_SUBPATHS`, builder path `/expenses`, `/expenses/new`, `/expenses/[expenseId]`, `/expenses/[expenseId]/edit`, dan pembaruan `sanitizeHouseholdSubpath` (termasuk penolakan `//...`).
- [`src/features/households/components/household-nav-links.tsx`](../src/features/households/components/household-nav-links.tsx) — Menambahkan item navigasi `Pengeluaran` pada sidebar desktop dan mobile bottom bar.
- [`src/app/(dashboard)/h/[householdId]/page.tsx`](../src/app/(dashboard)/h/[householdId]/page.tsx) — Menambahkan tombol tautan cepat `Pengeluaran` di header ruang kos.
- [`tests/unit/supabase-rpc-mappers.test.ts`](../tests/unit/supabase-rpc-mappers.test.ts) — Menambahkan unit test untuk ketiga RPC wrapper expense baru (seluruh test lama tidak diubah).

### 2.2 File Baru
- **UI Primitive:** [`src/components/ui/textarea.tsx`](../src/components/ui/textarea.tsx)
- **Domain Integration, Validation, Idempotency, Data Access & Actions:**
  - [`src/features/expenses/constants.ts`](../src/features/expenses/constants.ts)
  - [`src/features/expenses/errors.ts`](../src/features/expenses/errors.ts)
  - [`src/features/expenses/idempotency.ts`](../src/features/expenses/idempotency.ts)
  - [`src/features/expenses/live-split-preview.ts`](../src/features/expenses/live-split-preview.ts)
  - [`src/features/expenses/schemas.ts`](../src/features/expenses/schemas.ts)
  - [`src/features/expenses/queries.ts`](../src/features/expenses/queries.ts)
  - [`src/features/expenses/service.ts`](../src/features/expenses/service.ts)
  - [`src/features/expenses/actions.ts`](../src/features/expenses/actions.ts)
- **Komponen UI (`split-preview-workbench.tsx` Phase 0 tidak disentuh):**
  - [`src/features/expenses/components/expense-status-badge.tsx`](../src/features/expenses/components/expense-status-badge.tsx)
  - [`src/features/expenses/components/expense-filters.tsx`](../src/features/expenses/components/expense-filters.tsx)
  - [`src/features/expenses/components/expense-form.tsx`](../src/features/expenses/components/expense-form.tsx)
  - [`src/features/expenses/components/void-expense-dialog.tsx`](../src/features/expenses/components/void-expense-dialog.tsx)
- **App Router Pages, Loading Skeletons & Error Boundaries:**
  - [`src/app/(dashboard)/h/[householdId]/expenses/page.tsx`](../src/app/(dashboard)/h/[householdId]/expenses/page.tsx) (+ `loading.tsx`, `error.tsx`)
  - [`src/app/(dashboard)/h/[householdId]/expenses/new/page.tsx`](../src/app/(dashboard)/h/[householdId]/expenses/new/page.tsx) (+ `loading.tsx`, `error.tsx`)
  - [`src/app/(dashboard)/h/[householdId]/expenses/[expenseId]/page.tsx`](../src/app/(dashboard)/h/[householdId]/expenses/[expenseId]/page.tsx) (+ `loading.tsx`, `error.tsx`)
  - [`src/app/(dashboard)/h/[householdId]/expenses/[expenseId]/edit/page.tsx`](../src/app/(dashboard)/h/[householdId]/expenses/[expenseId]/edit/page.tsx) (+ `loading.tsx`, `error.tsx`)
- **Pengujian Baru:**
  - [`tests/unit/expense-schemas-and-idempotency.test.ts`](../tests/unit/expense-schemas-and-idempotency.test.ts)
  - [`tests/unit/expense-ui-and-actions.test.ts`](../tests/unit/expense-ui-and-actions.test.ts)
  - [`tests/integration/phase3a-expenses.integration.test.ts`](../tests/integration/phase3a-expenses.integration.test.ts)

*(Tidak ada perubahan pada `supabase/migrations/00001`–`00011`, `package.json`, atau `package-lock.json`.)*

---

## 3. Integrasi RPC & Pembaruan `src/lib/supabase/rpc.ts`

| Wrapper Function | PostgreSQL RPC | Parameter & Return |
| --- | --- | --- |
| `rpcCreateExpenseWithShares` | `public.create_expense_with_shares` | 10 parameter (`p_household_id`, `p_title`, `p_category`, `p_amount` via `bigintToRpcNumber`, `p_paid_by`, `p_split_method`, `p_expense_date`, `p_notes`, `p_shares` via `serializeSharesForExpenseRpc`, `p_idempotency_key`) → `{ expenseId, version, replayed }`. |
| `rpcAmendExpenseWithShares` | `public.amend_expense_with_shares` | 10 parameter (`p_expense_id`, `p_title`, `p_category`, `p_amount`, `p_paid_by`, `p_split_method`, `p_expense_date`, `p_notes`, `p_amend_reason`, `p_shares`) → `{ newExpenseId, previousExpenseId, version }`. |
| `rpcVoidExpense` | `public.void_expense` | 2 parameter (`p_expense_id`, `p_reason`) → `{ expenseId, status, voidedAt }`. |

Seluruh response kosong (`[]` atau `null`) dikembalikan sebagai `EMPTY_RPC_RESPONSE` dan error PostgreSQL dipetakan aman lewat `mapExpenseDbError` tanpa mengekspos detail SQL atau nama tabel internal.

---

## 4. Implementasi Idempotency Key Lifecycle & Error Mapping

- **Lifecycle Sisi Klien ([`idempotency.ts`](../src/features/expenses/idempotency.ts) & [`expense-form.tsx`](../src/features/expenses/components/expense-form.tsx)):**
  - Halaman `/expenses/new` membangkitkan UUID v4 (`crypto.randomUUID()`).
  - *Retry* akibat timeout/gangguan jaringan dengan payload identik mempertahankan key yang sama (`serializeCanonicalExpenseDraftSignature`).
  - Perubahan field apa pun setelah percobaan submit atau respons `IDEMPOTENCY_KEY_CONFLICT` otomatis merotasi key ke UUID baru via `resolveNextExpenseIdempotencyKey`.
  - Ketika server mengembalikan `replayed: true`, pengguna diarahkan ke `/expenses/[expenseId]?replayed=1` dengan banner informatif tenang tanpa memicu side-effect atau audit duplikat.
- **Pemetaan Error Bahasa Indonesia ([`errors.ts`](../src/features/expenses/errors.ts)):**
  - Mencakup penuh: `PENDING_SETTLEMENT_CONFLICT`, `IDEMPOTENCY_KEY_CONFLICT`, `UNAUTHENTICATED`, `FORBIDDEN_NOT_MEMBER`, `42501`, `FORBIDDEN_NOT_OWNER_OR_ADMIN`, `EXPENSE_NOT_FOUND`, `EXPENSE_NOT_ACTIVE`, `REASON_REQUIRED`, `INVALID_EXPENSE_TITLE`, `INVALID_EXPENSE_CATEGORY`, `INVALID_SPLIT_METHOD`, `AMOUNT_OUT_OF_RANGE`, `INVALID_MONEY_FORMAT`, `EXPENSE_NOTES_TOO_LONG`, `ACCOUNTING_DATE_TOO_FAR_IN_FUTURE`, `INVALID_DATE_FORMAT`, `INVALID_PAID_BY_MEMBER`, `INVALID_SHARE_PARTICIPANT`, `DUPLICATE_SHARE_PARTICIPANT`, `INVALID_SHARES_PAYLOAD`, `SHARE_SUM_MISMATCH`, `SHARE_CALCULATION_MISMATCH`, `PERCENTAGE_SUM_INVALID`, `23505`, dan `57014`.

---

## 5. Verifikasi Keamanan & Isolasi Multi-Household

- **Otorisasi URL-First:** Seluruh 4 rute (`/expenses`, `/expenses/new`, `/expenses/[expenseId]`, `/expenses/[expenseId]/edit`) menggunakan `export const dynamic = "force-dynamic"`, `metadata` statis generik, dan memanggil `getVerifiedHouseholdContext` (`supabase.auth.getUser()` + verifikasi `household_members.status = 'active'` di bawah RLS).
- **Server Actions:** `createExpenseAction`, `amendExpenseAction`, dan `voidExpenseAction` memverifikasi `getUser()` di server, memvalidasi ulang input dengan Zod + `activeMemberIds`, memeriksa kecocokan `household_id` untuk `amend`/`void` sebelum memanggil RPC, dan memeriksa kepemilikan (`created_by === userId || role === 'admin'`).
- **Isolasi Client State:** React `key` berbasis `householdId` (dan `expenseId`/`version`) dipasang pada `ExpenseFilters`, `ExpenseForm`, dan `VoidExpenseDialog`, ditambah `resolveScopedExpenseFormState` & `resolveScopedVoidExpenseState` agar pesan error lintas-kos tidak pernah bocor.
- **Tanpa `service_role` / `localStorage`:** Secret scan pada `.next/static` dan `src/` menghasilkan **0 temuan**.
- **Error Boundary Aman:** Seluruh `error.tsx` baru mengarah ke `/onboarding?mode=switch` tanpa menampilkan stack trace atau pesan SQL mentah.

---

## 6. Safeguards Integritas Finansial

- **Pure Domain Engine Reuse:** Kalkulasi uang dan pembagian 100% menggunakan [`src/domain/`](../src/domain/) (`bigint`, `MoneyString`, `calculateExpenseShares`, `parseUserRupiahInput`, `parsePercentToBps`, `formatRupiah`, `formatBpsToPercent`, `assertValidAccountingDate`, `MAX_TRANSACTION_AMOUNT_IDR = 50.000.000n`). Nol floating-point arithmetic di seluruh modul Phase 3A.
- **Server-Side Recalculation:** `parseAndValidateExpenseMutationInput` selalu menghitung ulang `expense_shares` di server dari input form sebelum mengirim payload JSONB ke RPC PostgreSQL (yang juga menghitung ulang & memvalidasi ulang di database).
- **Conditional Blocking:** `PENDING_SETTLEMENT_CONFLICT` dipertahankan utuh di create, amend, dan void — reservasi pending settlement **tidak pernah** dibatalkan otomatis.
- **Non-Destructive Ledger:** Tidak ada operasi `DELETE` atau `UPDATE` langsung ke `public.expenses` / `public.expense_shares` dari kode aplikasi.

---

## 7. Daftar Test Case Baru & Hasil Aktual

| Jenis | File Test | Cakupan Utama | Hasil | Status |
| --- | --- | --- | :---: | :---: |
| **Unit** | [`supabase-rpc-mappers.test.ts`](../tests/unit/supabase-rpc-mappers.test.ts) | Mapper 10-arg `create_expense_with_shares`, `amend_expense_with_shares`, `void_expense`, empty response & error propagation | `7/7` file (`+1` test baru) | **PASS** |
| **Unit** | [`expense-schemas-and-idempotency.test.ts`](../tests/unit/expense-schemas-and-idempotency.test.ts) | Split `equal`/`custom`/`percentage` Hamilton, boundary `Rp 1`/`Rp 50M`/`Rp 0`/negatif/`>50M`/desimal, selisih `±Rp 1`, bps `!= 100%`, foreign/inactive member, tanggal `> H+1`, alasan amend/void, lifecycle rotation idempotency key, error mapper & sanitasi filter | `4/4` | **PASS** |
| **UI / Component** | [`expense-ui-and-actions.test.ts`](../tests/unit/expense-ui-and-actions.test.ts) | `computeLiveSplitPreview` (3 metode), render `ExpenseForm` (`create`/`amend`, `tabular-money`, disabled invalid submit), `ExpenseFilters`, `VoidExpenseDialog`, `ExpensesPage` (empty CTA & populated `v2`), `ExpenseDetailPage` (gating owner/admin vs member non-owner & banner `replayed`), `loading.tsx`, `error.tsx`, sanitasi subpath `/expenses/*` | `5/5` | **PASS** |
| **Integration (Live DB)** | [`phase3a-expenses.integration.test.ts`](../tests/integration/phase3a-expenses.integration.test.ts) | End-to-end `executeCreateExpenseForUser` (`equal`, `custom`, `percentage`), verifikasi saldo per-member, replay (`replayed: true`), `IDEMPOTENCY_KEY_CONFLICT`, isolasi lintas-kos (`Eka`), penolakan `Dodi` nonaktif, `> Rp 50M`, `amend` (`v1→v2`, non-owner ditolak, re-amend `v1` ditolak), `void` (non-destruktif), dan `PENDING_SETTLEMENT_CONFLICT` pada create/amend/void | `4/4` (`8504ms`) | **PASS** |

---

## 8. Regression Phase 0–2E + `DB-GAP-01`

| Suite | Perintah | Hasil | Durasi | Status |
| --- | --- | :---: | :---: | :---: |
| Unit + UI Tests (Phase 0–3A) | `npm.cmd test` | **21/21 files, 140/140 tests** | `6.09s` | **PASS** |
| Live Integration Suite (Phase 1–3A) | `npm.cmd run test:integration` | **8/8 files, 62/62 tests** (Phase 1: `17`, 2A: `3`, 2B: `4`, 2C: `8`, 2D: `6`, 2E: `5`, DB-GAP-01: `15`, Phase 3A: `4`) | `154.26s` | **PASS** |

---

## 9. Hasil Typecheck, ESLint, Production Build, Secret Scan & `npm audit`

| Gate | Perintah | Hasil Aktual | Status |
| --- | --- | --- | :---: |
| TypeScript Strict | `npm.cmd run typecheck` | `EXIT_TYPECHECK=0` (0 error) | **PASS** |
| ESLint | `npm.cmd run lint` | `EXIT_LINT=0` (0 error, 0 warning) | **PASS** |
| Production Build | `npm.cmd run build` | `EXIT_BUILD=0` (seluruh 4 rute baru `/h/[householdId]/expenses/*` terkompilasi sebagai dynamic `ƒ`) | **PASS** |
| Secret Scan | PowerShell `Select-String` pada `.next/static` & `src/` | `.next/static`: **0 matches**, `src/`: **0 matches** | **PASS** |
| Dependency Security Audit | `npm.cmd audit` | **`found 0 vulnerabilities`** (`EXIT_AUDIT=0`) | **PASS** |

---

## 10. Known Limitations & Remaining Findings

1. **Verifikasi Interaksi Browser Manual (Visual / Responsive 375px–1440px):** **NOT VERIFIED** — seluruh halaman telah diuji via SSR component rendering (`renderToStaticMarkup`), production build, dan live Supabase integration suite; pengujian interaktif visual langsung di browser (termasuk keyboard focus trap modal Void dan transisi tab mobile 375px) belum dijalankan dalam sesi ini.
2. **Pre-existing Supabase Auth Notice (`auth_leaked_password_protection`):** Pengaturan dashboard Supabase Auth bawaan proyek (di luar cakupan kode Phase 3A), tetap direkomendasikan diaktifkan sebelum rilis produksi.
3. **Batas Cakupan Phase 3A:** Sesuai instruksi ketat, Phase 3B (Settlements UI), 3C (Settings & Member Lifecycle UI), 3D (Chore Scheduler UI), 3E (Dashboard & Monthly Reports UI), dan `recharts` **belum** dimulai atau dipasang.

---

**Status Akhir: `READY FOR PHASE 3A REVIEW`**  
*Eksekusi berhenti di sini. Menunggu review dan persetujuan sebelum melanjutkan ke Phase 3B.*
