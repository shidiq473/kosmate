# KosMate — System Architecture & Security Blueprint

**Stack Utama:** Next.js (App Router) · TypeScript · Tailwind CSS · Supabase (Auth + PostgreSQL + RLS) · Recharts · Vercel  
**Versi Dokumen:** 1.2 (Final Pre-Implementation Specification)  
**Tanggal:** 26 Desember 2026  
**Dokumen Pendamping:** [FINANCIAL_LEDGER_RULES.md](./FINANCIAL_LEDGER_RULES.md) · [SECURITY_REVIEW.md](./SECURITY_REVIEW.md)

---

## 1. Gambaran Arsitektur Sistem

KosMate menerapkan arsitektur modular berlapis (*Layered Modular Monolith*) di atas Next.js App Router dan Supabase. UI components tidak boleh menjalankan query database langsung atau menyimpan logika kalkulasi keuangan di dalam komponen presentasi.

```mermaid
flowchart TD
    B["Browser Client (React & Recharts)"] --> MW["Next.js Middleware (@supabase/ssr Session Refresh)"]
    MW --> RSC["App Router Pages & Layouts (React Server Components)"]
    B --> SA["Next.js Server Actions (Mutations)"]
    RSC --> Q["Feature Queries (src/features/*/queries.ts)"]
    SA --> V["Zod Validation Schemas"]
    V --> D["Pure Domain Engine (src/domain/)"]
    Q --> SB["Supabase SSR Client (Anon Key + User Cookie JWT)"]
    D --> SB
    SB --> AUTH["Supabase Auth"]
    SB --> REST["PostgREST API (RLS TO authenticated)"]
    SB --> RPC["PostgreSQL Atomic RPCs (14 RPCs + Advisory Locks)"]
    REST --> DB[("PostgreSQL (11 Tables, public + private Schema)")]
    RPC --> DB
```

### Prinsip Pemisahan Tanggung Jawab
- **`src/domain/`**: Fungsi TypeScript murni tanpa dependensi React, Next.js, atau Supabase (aritmatika Rupiah `bigint` & `MoneyString`, split calculator `equal/custom/percentage` dengan *Largest Remainder*, *Min-Cash-Flow Debt Simplifier*, helper tanggal berbasis `households.timezone`). Mudah di-unit-test secara terisolasi.
- **`src/features/*/`**: Setiap modul MVP (`auth`, `households`, `expenses`, `settlements`, `chores`, `dashboard`, `reports`) membungkus *schemas* (Zod), *queries* (pembacaan RSC), *actions* (Server Actions), dan komponen fitur.
- **`src/components/ui/`**: Primitif desain (*Button, Input, Select, Dialog, Badge, Skeleton, EmptyState, DataTable*) bebas logika bisnis.
- **`src/lib/supabase/`**: Inisialisasi client browser, server, dan middleware menggunakan `NEXT_PUBLIC_SUPABASE_URL` dan `NEXT_PUBLIC_SUPABASE_ANON_KEY` saja.

---

## 2. Identifikasi Potensi Masalah Teknis & Solusi Rekayasa

Berikut adalah 7 potensi masalah teknis paling kritis pada aplikasi *shared finance & co-living* beserta pendekatan mitigasinya di KosMate:

| # | Potensi Masalah Teknis | Dampak Bila Tidak Ditangani | Solusi Arsitektur KosMate |
| --- | --- | --- | --- |
| 1 | **Selisih Pembulatan Rupiah (*Rounding Drift*)** | `Rp 100.000 / 3` menjadi `33.333 × 3 = 99.999` (hilang `Rp 1` setiap transaksi) | Gunakan integer `BIGINT` satuan `Rp 1`. `equal` membagikan sisa `r = total % n` sebesar `+1` secara deterministik (`user_id ASC`); `percentage` menggunakan *basis points* (`0..10000`) & **Largest Remainder Method (Hamilton's Method)** sehingga `SUM(share) === amount` selalu tepat. |
| 2 | **Pembayaran Ganda & Race Condition `pending`** | Klik ganda atau 2 debitor membayar kreditor yang sama serentak melewati saldo | Pisahkan `confirmed_balance` vs reservasi `pending_out`/`pending_in`. Validasi `0 < A <= max_settleable(payer, payee)` di bawah `pg_advisory_xact_lock(hashtextextended(household_id, 202601))` + `idempotency_key UNIQUE`. Lihat [FINANCIAL_LEDGER_RULES.md](./FINANCIAL_LEDGER_RULES.md). |
| 3 | **Partial Failure / Hilangnya Jejak Audit** | Insert parsial atau `DELETE` permanen merusak histori pembukuan | Seluruh mutasi finansial via RPC atomik; larang `DELETE` permanen (`REVOKE` + trigger); edit pengeluaran memakai versi `'superseded' -> v+1`, hapus memakai `'voided'`, koreksi settlement `'completed'` memakai baris `'reversal'`. |
| 4 | **Infinite Recursion & Risiko `SECURITY DEFINER`** | Subquery ke `household_members` menyebabkan `42P17` atau helper publik terbuka ke API | Letakkan helper (`is_household_member`, `is_household_admin`, `handle_new_user`) di schema `private` (tidak terekspos PostgREST) dengan `SET search_path = ''` dan referensi *schema-qualified*. |
| 5 | **Integritas Historis & Privasi Kontak** | Hapus permanen member merusak laporan; `payment_info` bocor ke mantan anggota | *Soft-deactivate* (`status = 'inactive'`, saldo wajib `0` & `pending = 0`). Pisahkan `phone`/`payment_info` ke `profile_sensitive_details` (RLS *self-only*); rekan aktif akses via `get_household_member_directory` dengan masking. |
| 6 | **Kebingungan Konteks Multi-Household Antar Tab** | Dua tab Kos A & Kos B memakai state global yang sama dan salah target simpan | Gunakan **`/h/[householdId]/...`** sebagai sumber konteks utama. `profile_sensitive_details.active_household_id` hanya preferensi redirect `/` privat. Server Action wajib memvalidasi membership untuk `householdId` eksplisit tersebut. |
| 7 | **Timezone Drift & Campuran Periode Laporan** | Transaksi `23:30 WIB` masuk bulan depan; pelunasan Januari tercampur ke pengeluaran Desember | Simpan `DATE` menurut `households.timezone` (terpisah dari UTC `TIMESTAMPTZ`). Laporan Bulanan memisahkan Bagian A (Pengeluaran `expense_date`), Bagian B (Pelunasan `payment_date`), dan Bagian C (Rekonsiliasi Opening → Closing). |

---

## 3. Alur Autentikasi & Authorization (3-Layer Defense-in-Depth)

### 3.1 Diagram Alur Sesi, Route Protection & Mutasi

```mermaid
sequenceDiagram
    actor U as "Pengguna"
    participant MW as "Next.js Middleware"
    participant SA as "App Router / Server Action"
    participant SAu as "Supabase Auth"
    participant DB as "PostgreSQL (RLS & RPC)"

    U->>MW: "Request /dashboard atau /join?token=..."
    MW->>SAu: "getUser() untuk verifikasi & refresh cookie JWT"
    alt "Tidak Ada Sesi Valid"
        MW-->>U: "Redirect ke /login?next=..."
    else "Sesi Valid"
        MW->>SA: "Lanjutkan request dengan cookie terbaru"
        SA->>DB: "Cek household_members aktif"
        alt "Belum Punya Household & bukan /onboarding atau /join"
            SA-->>U: "Redirect ke /onboarding"
        else "Punya Household Aktif"
            SA->>DB: "Query data / panggil RPC (JWT user)"
            DB-->>DB: "Evaluasi RLS (is_household_member / admin)"
            DB-->>SA: "Data terisolasi / hasil transaksi"
            SA-->>U: "Render RSC / return hasil aksi"
        end
    end
```

### 3.2 Tiga Lapisan Otorisasi (*Defense-in-Depth*)
1. **Lapisan 1 — Middleware & Route Layout (`/h/[householdId]/...`):**  
   Memastikan cookie sesi segar via `supabase.auth.getUser()` (bukan `getSession()` saja), mengalihkan user anonim ke `/login`, dan mengarahkan `/` ke `profile_sensitive_details.active_household_id` yang masih aktif (atau household aktif pertama, atau `/onboarding`).
2. **Lapisan 2 — Server Actions & Domain Validation:**  
   Setiap Server Action menerima `householdId` eksplisit, memvalidasi format UUID + skema Zod (`MoneyString`), memverifikasi keanggotaan aktif pengguna tersebut di `householdId` yang diminta, dan menghitung ulang pembagian tagihan menggunakan `bigint` di `src/domain/split-calculator.ts`.
3. **Lapisan 3 — PostgreSQL RLS, `REVOKE/GRANT` & RPC Hardening:**  
   Lapisan penegakan akhir di database: RLS `TO authenticated`, schema `private` tidak terekspos, pencabutan hak tulis langsung pada tabel finansial, `SECURITY DEFINER` teraudit dengan `SET search_path = ''`, serta advisory lock transaksi. *(Catatan: RLS **tidak** menjamin keamanan absolut secara tunggal; analisis batasan & risiko residual ada di [SECURITY_REVIEW.md](./SECURITY_REVIEW.md)).*

---

## 4. Struktur Folder Proyek

```text
kosmate/
├── docs/
│   ├── PRODUCT_SPEC.md
│   ├── DATABASE_SCHEMA.md
│   ├── SYSTEM_ARCHITECTURE.md
│   ├── DEVELOPMENT_ROADMAP.md
│   ├── FINANCIAL_LEDGER_RULES.md
│   └── SECURITY_REVIEW.md
├── supabase/
│   ├── config.toml                   # db_schemas = ["public"] (private non-exposed HTTP)
│   ├── migrations/
│   │   ├── 00001_schemas_enums_and_config.sql
│   │   ├── 00002_core_tables_and_constraints.sql
│   │   ├── 00003_indexes_and_triggers.sql
│   │   ├── 00004_rls_and_privileges.sql
│   │   ├── 00005_views_and_household_rpcs.sql
│   │   └── 00006_financial_ledger_rpcs.sql
│   └── seed.sql                      # Khusus pengembangan lokal
├── src/
│   ├── app/
│   │   ├── (auth)/
│   │   │   ├── login/page.tsx
│   │   │   ├── register/page.tsx
│   │   │   └── layout.tsx
│   │   ├── (onboarding)/
│   │   │   └── onboarding/page.tsx
│   │   ├── join/page.tsx             # Terima undangan via ?token=... atau input kode (hashed di server)
│   │   ├── (dashboard)/
│   │   │   ├── layout.tsx            # Shell aplikasi & switcher antar household
│   │   │   ├── account/
│   │   │   │   └── profile/page.tsx  # Profil (avatar inisial), telepon, payment_info & privasi
│   │   │   └── h/[householdId]/
│   │   │       ├── layout.tsx        # Verifikasi membership aktif untuk householdId URL
│   │   │       ├── dashboard/page.tsx
│   │   │       ├── expenses/
│   │   │       │   ├── page.tsx
│   │   │       │   ├── new/page.tsx
│   │   │       │   └── [expenseId]/page.tsx # Detail, riwayat versi, amend & void
│   │   │       ├── settlements/page.tsx     # Confirmed balance, pending & reversal
│   │   │       ├── chores/page.tsx
│   │   │       ├── reports/page.tsx         # Pemisahan Expense, Settlement & Rekonsiliasi
│   │   │       ├── members/page.tsx
│   │   │       └── settings/page.tsx        # Info & timezone household (admin)
│   │   ├── auth/callback/route.ts
│   │   ├── globals.css               # Design tokens (Forest Green & Cream)
│   │   ├── layout.tsx                # Plus Jakarta Sans + metadata
│   │   └── page.tsx                  # Redirect ke /dashboard atau landing page ringkas
│   ├── components/
│   │   ├── ui/                       # Primitif reusable (Button, Input, Dialog, Badge, Skeleton)
│   │   ├── layout/                   # Sidebar, MobileBottomNav, HouseholdSwitcher, PageHeader
│   │   └── feedback/                 # EmptyState, ErrorState, TableSkeleton
│   ├── domain/                       # Business logic murni (tanpa I/O)
│   │   ├── money.ts                  # Format Rp, parsing integer aman, validasi BIGINT
│   │   ├── split-calculator.ts       # Equal, Custom, Percentage (Largest Remainder)
│   │   ├── debt-simplifier.ts        # Greedy Min-Cash-Flow algorithm
│   │   ├── date.ts                   # Helper timezone Asia/Jakarta & batas bulan YYYY-MM
│   │   └── constants.ts              # Label kategori, status, role bahasa Indonesia
│   ├── features/
│   │   ├── auth/                     # schemas.ts, actions.ts, components/
│   │   ├── households/               # schemas.ts, queries.ts, actions.ts, components/
│   │   ├── expenses/                 # schemas.ts, queries.ts, actions.ts, components/
│   │   ├── settlements/              # schemas.ts, queries.ts, actions.ts, components/
│   │   ├── chores/                   # schemas.ts, queries.ts, actions.ts, components/
│   │   ├── dashboard/                # queries.ts, components/
│   │   └── reports/                  # queries.ts, components/ (Recharts)
│   ├── lib/
│   │   ├── env.ts                    # Validasi environment variable (Zod)
│   │   ├── supabase/
│   │   │   ├── client.ts             # Browser client (anon key)
│   │   │   ├── server.ts             # Server Component / Action client (@supabase/ssr)
│   │   │   └── middleware.ts         # Session refresh helper
│   │   └── utils.ts                  # cn() helper & result/error helpers
│   ├── types/
│   │   └── database.types.ts         # Generated dari Supabase CLI
│   └── middleware.ts
├── tests/
│   ├── unit/                         # Vitest: domain math, split, debt simplifier, Zod
│   ├── integration/                  # Uji RLS & atomic RPC di Supabase lokal/staging
│   └── e2e/                          # Playwright: critical user journeys
├── .env.example                      # Template tanpa credential asli
├── next.config.ts
├── package.json
├── tsconfig.json
└── vitest.config.ts
```

---

## 5. Ringkasan Risiko Keamanan & Keputusan Teknis (v1.2)

Analisis ancaman terperinci, matriks `GRANT/REVOKE`, audit 14 RPC & helper `private`, kebijakan privasi `profile_sensitive_details`, penundaan upload avatar MVP, matriks 18 test case keamanan (`SEC-01` s.d. `SEC-18`), dan **risiko residual** terdokumentasi penuh pada [SECURITY_REVIEW.md](./SECURITY_REVIEW.md).

### Ringkasan Keputusan Arsitektur Utama
1. **Presisi Moneter `BIGINT` -> `MoneyString` -> TypeScript `bigint`** dengan batas tunggal **`Rp 50.000.000`** (`src/domain/constants.ts` & `private.max_transaction_amount_idr()`; detail di [FINANCIAL_LEDGER_RULES.md](./FINANCIAL_LEDGER_RULES.md)).
2. **Pemisahan `confirmed_balance` vs Reservasi `pending` Settlement** dengan `pg_advisory_xact_lock`, `idempotency_key`, tanpa auto-expire > 72 jam (badge *"Perlu Ditindaklanjuti"*, pengingat 1x/24 jam, & eskalasi admin).
3. **Auditabilitas Keuangan Tanpa Hapus Permanen:** `expenses` memakai `superseded`/`voided`, `settlements` `'completed'` dikoreksi lewat baris `'reversal'` oleh `payee_id` atau `admin` aktif dengan alasan wajib, seluruh event sensitif masuk `audit_logs` tanpa PII.
4. **URL-First Multi-Household Context (`/h/[householdId]/...`)** dengan `profile_sensitive_details.active_household_id` sebatas preferensi redirect privat `/`.
5. **Mutasi via Next.js Server Actions + 14 RLS-Safe RPC (Tanpa `SERVICE_ROLE_KEY`)**, schema `private` non-exposed HTTP, hashing SHA-256 kode/token undangan, dan **inisial nama** sebagai avatar MVP (tanpa bucket `avatars`).
6. **Materialisasi Instance Jadwal Piket Berulang** dengan constraint unik `(chore_id, scheduled_date)`.

### Variabel Lingkungan yang Dibutuhkan Saat Implementasi
Tidak ada kredensial yang dikarang pada tahap ini. Saat masuk tahap koneksi database, aplikasi hanya membutuhkan `.env.local` berisi:
- `NEXT_PUBLIC_SUPABASE_URL` — URL proyek Supabase.
- `NEXT_PUBLIC_SUPABASE_ANON_KEY` — Publishable/Anon Key Supabase.
- `NEXT_PUBLIC_APP_URL` — URL aplikasi (mis. `http://localhost:3000` saat lokal, domain Vercel saat produksi).
