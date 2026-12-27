# KosMate — Development Roadmap & Testing Strategy

**Versi Dokumen:** 1.2 (Final Pre-Implementation Specification)  
**Tanggal:** 26 Desember 2026  
**Dokumen Pendamping:** [FINANCIAL_LEDGER_RULES.md](./FINANCIAL_LEDGER_RULES.md) · [SECURITY_REVIEW.md](./SECURITY_REVIEW.md)

---

## 1. Strategi Pengembangan Bertahap

KosMate dibangun dengan pendekatan **foundation-first & vertical slices**:
- Fondasi skema database, keamanan RLS, dan mesin aritmatika domain diselesaikan dan diuji terlebih dahulu.
- Setiap fase berikutnya menghasilkan modul fungsional yang terhubung langsung ke Supabase (tanpa mock backend pada alur produksi).
- Tidak melanjutkan ke fase berikutnya sebelum kriteria *Definition of Done (DoD)* fase berjalan terpenuhi.

---

## 2. Roadmap Implementasi (Phase 0 – Phase 7)

### Ringkasan Alur Ketergantungan

```mermaid
flowchart LR
    P0["Phase 0: Foundation & Design Tokens"] --> P1["Phase 1: DB Schema, RLS & RPC"]
    P1 --> P2["Phase 2: Auth & Profile"]
    P2 --> P3["Phase 3: Household & Invitations"]
    P3 --> P4["Phase 4: Expenses & Bill Split"]
    P4 --> P5["Phase 5: Ledger & Settlements"]
    P3 --> P6["Phase 6: Chore Scheduler"]
    P5 --> P7["Phase 7: Dashboard, Reports & Deploy"]
    P6 --> P7
```

---

### Phase 0 — Project Foundation, Design Tokens & Tooling
- **Tujuan:** Menyiapkan fondasi Next.js App Router, konfigurasi ketat TypeScript, design tokens KosMate, dan tooling pengujian.
- **Deliverables Utama:**
  - Inisialisasi Next.js App Router + TypeScript strict + Tailwind CSS.
  - Konfigurasi font `Plus Jakarta Sans` dan design tokens (*Forest Green*, *Off-white/Cream*, *Muted Sage*, `tabular-nums`) di `src/app/globals.css`.
  - Primitif UI reusable dasar (`Button`, `Input`, `Label`, `Card`, `Badge`, `Dialog`, `Skeleton`, `EmptyState`, `ErrorState`).
  - Setup `@supabase/ssr` helpers (`client.ts`, `server.ts`, `middleware.ts`), `src/lib/env.ts` (Zod), `.env.example`, dan konfigurasi Vitest.
  - Implementasi utility murni awal: `src/domain/constants.ts` (`MAX_TRANSACTION_AMOUNT_IDR = 50_000_000n`, single source), `src/domain/money.ts` (`bigint`, `MoneyString`, `parsePercentToBps`, `formatRupiah` aman tanpa `Number`), dan `src/domain/date.ts` (berbasis `households.timezone`).
- **Dependensi:** Persetujuan dokumen perencanaan (`docs/`).
- **DoD:** `tsc --noEmit`, `npm run lint`, dan `npm run build` lulus tanpa error; tidak ada secret di repository.

### Phase 1 — Database Schema, RLS & Atomic RPC Migrations
- **Tujuan:** Membangun fondasi PostgreSQL produksi yang aman, terisolasi per household, dan atomik.
- **Deliverables Utama:**
  - File migrasi berurutan `supabase/migrations/00001` s.d. `00006` sesuai [DATABASE_SCHEMA.md](./DATABASE_SCHEMA.md).
  - Seluruh 11 tabel (urutan linear bebas siklus, composite FK `household_id`, termasuk `profile_sensitive_details` & `audit_logs`), schema `private` non-exposed HTTP, `private.max_transaction_amount_idr()`, `REVOKE/GRANT` least-privilege (`SELECT`-only `household_members`), RLS `TO authenticated`, view `household_member_balances` (`security_invoker = true`), dan seluruh **14 RPC** atomik (tanpa bucket `avatars` di MVP).
  - Jalankan Supabase Advisors (`get_advisors` / `supabase db advisors`) dan generate TypeScript types (`src/types/database.types.ts`).
- **Dependensi:** Phase 0 + proyek Supabase aktif (URL & koneksi migrasi).
- **DoD:** Migrasi berjalan bersih dari nol; seluruh uji isolasi RLS & rollback transaksi RPC lulus.

### Phase 2 — Authentication, Session Guard & User Profile
- **Tujuan:** Mengaktifkan manajemen akun yang aman dan alur proteksi route.
- **Deliverables Utama:**
  - Halaman `/register` dan `/login` dengan validasi Zod & state error ramah pengguna.
  - `src/middleware.ts` untuk refresh cookie sesi via `getUser()` dan proteksi route.
  - Aksi logout dan handler callback `/auth/callback`.
  - Halaman `/account/profile` untuk memperbarui nama lengkap, telepon, `payment_info`, dan toggle privasi (`phone_visibility`, `payment_info_visibility`). Tampilan avatar memakai komponen reusable **`AvatarInitials`** (upload foto ditunda dari MVP).
- **Dependensi:** Phase 1.
- **DoD:** Pengguna dapat register, login, refresh browser tetap login, edit profil, dan logout; akses `/dashboard` tanpa login selalu redirect ke `/login`.

### Phase 3 — Household Management & Invitation Flow
- **Tujuan:** Menghadirkan kemampuan multi-household dan kolaborasi undangan anggota.
- **Deliverables Utama:**
  - Layout `/h/[householdId]/layout.tsx` (URL-first context + verifikasi membership aktif per route), Sidebar desktop, Bottom Navigation mobile, dan *Household Switcher*.
  - Halaman `/onboarding` (Buat Kos baru atau Gabung dengan kode undangan) dan redirect `/` memakai `profile_sensitive_details.active_household_id` sebatas preferensi terakhir privat.
  - RPC integration: `create_household_with_admin`, `accept_household_invitation` (menerima SHA-256 hash & validasi `invited_email`), `update_household_member_role`, `deactivate_or_leave_member`, `get_household_member_directory`.
  - Halaman `/h/[householdId]/members` (generator kode & link tampil sekali dengan `code_hint`, revoke undangan, direktori anggota dengan masking privasi).
  - Halaman `/join` (hashing input di Server Action sebelum lookup) dan `/h/[householdId]/settings` (info & timezone kos khusus `admin`).
- **Dependensi:** Phase 2.
- **DoD:** Dua akun berbeda dapat membuat kos, mengirim link/kode undangan, bergabung, dan berpindah antar kos tanpa kebocoran data lintas kelompok.

### Phase 4 — Shared Expense & Automatic Bill Split Engine
- **Tujuan:** Mengimplementasikan pencatatan pengeluaran bersama dan 3 metode pembagian presisi `Rp 1`.
- **Deliverables Utama:**
  - Pure engine `src/domain/split-calculator.ts` berbasis `bigint` (`equal`, `custom`, `percentage` dengan integer *basis points* & *Largest Remainder Method*).
  - Unit test komprehensif untuk seluruh skenario pembulatan, batas tunggal `Rp 50.000.000`, dan validasi selisih (`FIN-01` s.d. `FIN-08`).
  - Form tambah pengeluaran (`/h/[householdId]/expenses/new`) & halaman detail `/h/[householdId]/expenses/[expenseId]` dengan riwayat versi (`v1 -> v2`), aksi **Revisi (*Amend*)**, dan **Pembatalan (*Void*)** dengan alasan wajib.
  - Halaman riwayat `/h/[householdId]/expenses` dengan filter bulan, kategori, pembayar, status (`active` default / `superseded` / `voided`), dan pencarian judul.
  - Integrasi RPC `create_expense_with_shares`, `amend_expense_with_shares`, dan `void_expense` (termasuk penanganan error `PENDING_SETTLEMENT_CONFLICT`).
- **Dependensi:** Phase 3.
- **DoD:** Pengeluaran tersimpan secara atomik dengan `SUM(share_amount) === amount` tepat `Rp 1`; member biasa tidak dapat mengedit/menghapus pengeluaran member lain.

### Phase 5 — Ledger, Debt Simplification & Settlements
- **Tujuan:** Menampilkan saldo transparan, rekomendasi transfer minimal, dan pencatatan pelunasan bebas pembayaran ganda.
- **Deliverables Utama:**
  - Pure engine `src/domain/debt-simplifier.ts` (*Greedy Min-Cash-Flow* berbasis `bigint` atas `projected_balance`).
  - Halaman `/h/[householdId]/settlements`: pemisahan jelas **Saldo Terkonfirmasi**, **Reservasi Pending** (tanpa auto-expire; badge *"Perlu Ditindaklanjuti"* bila > 72 jam + tombol pengingat 1x/24 jam + eskalasi ke `admin`), saran *"Siapa Harus Membayar Siapa"*, tombol *"Catat Bayar"* (dengan `idempotency_key` & batas `max_settleable`), konfirmasi/pembatalan `'pending'`, serta **Reversal** untuk `'completed'` (oleh `payee_id` atau `admin` aktif dengan alasan wajib).
  - Tampilan `payment_info` penerima dari `get_household_member_directory` sesuai izin privasi.
  - Integrasi RPC `record_settlement`, `confirm_settlement`, `cancel_pending_settlement`, `reverse_completed_settlement`, dan `remind_or_escalate_pending_settlement`.
- **Dependensi:** Phase 4.
- **DoD:** `SUM(net_balance) === 0` selalu terpenuhi; klik ganda atau nominal melebihi sisa utang ditolak oleh database; saldo otomatis berkurang hanya saat status `completed`.

### Phase 6 — Chore Scheduler
- **Tujuan:** Menyediakan penjadwalan piket & tugas rumah yang jelas dan terlacak.
- **Deliverables Utama:**
  - Halaman `/chores`: tab `Mendatang & Terlambat`, `Riwayat Selesai`, dan `Daftar Tugas Master` (khusus `admin`).
  - Modal buat/edit tugas (`once`, `daily`, `weekly`, `monthly`) & penetapan anggota (`chore_assignments`).
  - Aksi centang selesai (`pending` -> `completed`) beserta pencatatan `completed_at`, badge `Terlambat`, dan auto-generate instance periode berikutnya untuk tugas berulang.
- **Dependensi:** Phase 3.
- **DoD:** Admin dapat mengatur jadwal & penanggung jawab; member dapat menyelesaikan tugas miliknya sendiri; riwayat tugas selesai tampil akurat.

### Phase 7 — Dashboard, Monthly Report (Recharts) & Production Hardening
- **Tujuan:** Menyatukan seluruh informasi menjadi insight eksekutif dan mempersiapkan rilis produksi di Vercel.
- **Deliverables Utama:**
  - Halaman `/h/[householdId]/dashboard`: 4 KPI cards, daftar ringkas *"Siapa Membayar Siapa"* (dari `projected_balance`), saldo terkonfirmasi vs pending, jadwal piket terdekat, grafik pengeluaran 6 bulan (Recharts), dan aktivitas terbaru gabungan.
  - Halaman `/h/[householdId]/reports`: pemilih bulan (`YYYY-MM`), **Bagian A Pengeluaran (`expense_date`)**, **Bagian B Pelunasan (`payment_date`)**, dan **Bagian C Rekonsiliasi Opening → Closing Balance**.
  - Audit seluruh 4 state UI (*loading skeleton, empty, error, validation feedback*).
  - Audit responsivitas (`375px` mobile vs `1440px` desktop), aksesibilitas kontras & fokus keyboard, verifikasi bundle client (tanpa secret key), dan deployment ke Vercel.
- **Dependensi:** Phase 5 & Phase 6.
- **DoD:** Seluruh pengujian E2E & production checklist lulus; deployment Vercel berjalan stabil dengan environment variables produksi.

---

## 3. Urutan Pengujian (Testing Sequence)

Pengujian dijalankan secara berurutan sebagai *quality gate* sebelum rilis:

### Tahap Uji 1 — Unit Testing Domain & Financial Math (`Vitest`)
1. **Equal Split:**
   - `Rp 100.000` dibagi 3 peserta -> `33.334`, `33.333`, `33.333` (total = `100.000`, deterministik berdasarkan `user_id ASC`).
   - `Rp 150.000` dibagi 3 peserta -> `50.000`, `50.000`, `50.000`.
   - `Rp 1` dibagi 3 peserta -> `1`, `0`, `0`.
2. **Percentage Split (*Largest Remainder*):**
   - `Rp 100.000` dengan `33.33%`, `33.33%`, `33.34%` -> tepat `100.000` tanpa sisa.
   - `Rp 10.000` dengan `33.33%`, `33.33%`, `33.34%` -> `3.333`, `3.333`, `3.334`.
   - Total persentase `99.99%` atau `100.01%` -> wajib ditolak.
3. **Custom Amount Split:**
   - Selisih `+Rp 1` atau `-Rp 1` dari total `amount` -> wajib ditolak.
   - Nominal negatif -> wajib ditolak.
4. **Net Balance & Debt Simplification:**
   - Verifikasi invariant `SUM(net_balance) === 0` pada variasi 2–6 penghuni.
   - Kasus rantai utang (A->B, B->C) disederhanakan menjadi 1 transfer (A->C).
   - Kasus seluruh saldo nol -> menghasilkan 0 rekomendasi transfer.
5. **Presisi `bigint`, `MoneyString` & Boundary Tanggal:**
   - Parsing persentase string `"33.33"` → `3333n` tanpa `parseFloat`.
   - `formatRupiah` untuk nilai `0n`, negatif `-125000n`, dan batas maksimum `50000000n`.
   - Penolakan nominal `> Rp 50.000.000`, `0`, negatif, atau desimal.
   - Transaksi pukul `23:45 WIB` di tanggal 31 tetap masuk bulan berjalan, bukan bulan berikutnya.

### Tahap Uji 2 — Schema & Validation Testing (`Zod` + `Vitest`)
- Boundary test seluruh input form: register/login, nama household, `MoneyString`, kode undangan, alasan amend/void/cancel/reversal, dan tugas piket.

### Tahap Uji 3 — Database, RLS Isolation, Concurrency & Security Testing
Menjalankan seluruh 18 skenario keamanan **`SEC-01` s.d. `SEC-18`** pada [SECURITY_REVIEW.md](./SECURITY_REVIEW.md) serta seluruh skenario finansial **`FIN-01` s.d. `FIN-14`** pada [FINANCIAL_LEDGER_RULES.md](./FINANCIAL_LEDGER_RULES.md), termasuk:
1. **Rollback & Immutability Ledger:** `create_expense_with_shares` tidak seimbang gagal tanpa orphan; `DELETE` di `expenses`/`expense_shares`/`settlements`/`audit_logs` ditolak.
2. **Konkurensi Settlement Paralel:** 2 koneksi serentak memanggil `record_settlement` dengan `idempotency_key` berbeda pada saldo yang sama -> tepat 1 sukses, 1 gagal `INSUFFICIENT_SETTLEABLE_BALANCE`.
3. **Konflik Pending vs Amend/Void:** `amend_expense_with_shares` atau `void_expense` yang mengurangi saldo di bawah reservasi `pending` -> gagal `PENDING_SETTLEMENT_CONFLICT`.
4. **Reversal Double-Entry:** `reverse_completed_settlement` mengembalikan saldo dengan benar dan menolak pemanggilan reversal kedua (`reversal_of_id UNIQUE`).
5. **Unique Recurring Chores:** Insert ganda `(chore_id, scheduled_date)` ditolak / di-skip oleh `ON CONFLICT DO NOTHING`.
6. **Aturan Keluar Kos:** `deactivate_or_leave_member` ditolak bila `confirmed_balance != 0`, masih ada `pending_out`/`pending_in`, atau admin terakhir.

### Tahap Uji 4 — End-to-End Critical User Journeys (`Playwright`)
Skenario multi-akun utuh dari awal hingga akhir:
1. User A mendaftar, membuat *Kos Melati*, membuat kode & link undangan.
2. User B dan User C mendaftar dan bergabung melalui link/kode undangan.
3. User A mencatat pengeluaran `Listrik` `Rp 300.000` (`equal`), User B mencatat `Internet` `Rp 250.000` (`percentage` `40/30/30`), User C mencatat `Galon & Gas` `Rp 75.000` (`custom`).
4. Verifikasi Dashboard ketiga akun menampilkan total bulan ini `Rp 625.000`, `SUM(net_balance) = 0`, dan daftar *"Siapa Harus Membayar Siapa"* konsisten.
5. Debitor mencatat pembayaran -> status `pending` (saldo belum berkurang) -> Kreditor mengonfirmasi -> status `completed` (saldo langsung terbarui).
6. User A membuat jadwal piket mingguan untuk User B -> User B menandai `completed` -> muncul di riwayat tugas.
7. Verifikasi halaman Laporan Bulanan sesuai angka transaksi sebenarnya.

### Tahap Uji 5 — UI/UX, Security Hygiene & Deployment Audit
- Cek tampilan di viewport desktop (`1440×900`) dan mobile (`375×812`) tanpa *horizontal overflow*.
- Cek seluruh empty/loading/error state.
- Pastikan tidak ada string `SERVICE_ROLE` atau kredensial rahasia di output build `.next/static`.
- Jalankan `tsc --noEmit`, `npm run lint`, `npm run test`, dan `npm run build` sebelum promosi ke produksi Vercel.

---

## 4. Checklist Persiapan Sebelum Deployment Vercel

- [ ] Proyek Supabase produksi dibuat, migrasi `00001`–`00006` telah diterapkan.
- [ ] URL Redirect Auth Supabase mencakup domain produksi Vercel (`https://<domain>/auth/callback`).
- [ ] Environment variables Vercel dikonfigurasi: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `NEXT_PUBLIC_APP_URL`.
- [ ] Konfirmasi `SUPABASE_SERVICE_ROLE_KEY` tidak terdaftar sebagai variabel `NEXT_PUBLIC_*`.
- [ ] Smoke test produksi: register, buat kos, catat pengeluaran, catat & konfirmasi settlement, dan buka laporan bulanan.
