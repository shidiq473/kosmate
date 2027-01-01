# KosMate — Phase 2C Completion Report (Household Onboarding)

**Tanggal:** 27 Desember 2026 *(diperbarui pasca-remediasi `00009`)*  
**Proyek Supabase:** `kosmate` (`rmczgjbaeozflinrbgrk`) — PostgreSQL `17.12.0.012`, region `ap-southeast-1`  
**Status Gate:** **`READY FOR REVIEW`** *(remediasi idempotency lintas-instance `00009` selesai; Phase 2D, Phase 2E, dan modul bisnis belum dimulai)*

---

## 1. Implementasi & Arsitektur

Phase 2C membangun fondasi **Household Onboarding** dan gerbang konteks **URL-first (`/h/[householdId]`)** di atas tabel & RPC yang sudah tersedia (tanpa membuat tabel, kolom, enum, maupun migrasi database baru):

- **Typed RPC Wrapper:** Menambahkan `rpcCreateHouseholdWithAdmin` pada [`src/lib/supabase/rpc.ts`](../src/lib/supabase/rpc.ts) yang membungkus RPC #1 `public.create_household_with_admin`.
- **Modul `src/features/households/`:**
  - [`constants.ts`](../src/features/households/constants.ts): Batas panjang karakter sesuai `CHECK` database (`name: 2..100`, `address <= 300`, `description <= 500`, `timezone: 3..64`), pilihan zona waktu Indonesia (`Asia/Jakarta`, `Asia/Makassar`, `Asia/Jayapura`) dari `@/domain`, dan helper `buildHouseholdPath`.
  - [`schemas.ts`](../src/features/households/schemas.ts): Validasi Zod 4 (`createHouseholdSchema`, `householdIdParamSchema`, `normalizeHouseholdName`) yang memvalidasi zona waktu IANA dan mengabaikan field sistem/role kiriman browser.
  - [`errors.ts`](../src/features/households/errors.ts): `HouseholdLoadError`, `mapHouseholdDbError`, dan `mapOnboardingQueryError` yang membersihkan detail internal SQL/PostgREST/nama tabel.
  - [`idempotency.ts`](../src/features/households/idempotency.ts): Proteksi 3 lapis terhadap submit berulang/paralel — lock serialisasi per `userId` in-process, cache `idempotencyKey` (TTL 10 menit, bounded 500 entri), serta `classifyExistingOwnedHouseholdDuplicate` (replay otomatis dalam jendela 60 detik lintas instance, konflik nama aktif setelah 60 detik).
  - [`service.ts`](../src/features/households/service.ts): Helper server-only `executeCreateHouseholdForUser` (**di luar** file `"use server"` agar tidak terbuka sebagai Server Action endpoint).
  - [`queries.ts`](../src/features/households/queries.ts): `getOnboardingPageData()` dan `getVerifiedHouseholdContext()` dengan verifikasi `supabase.auth.getUser()` server-side dan RLS aktif.
  - [`actions.ts`](../src/features/households/actions.ts): Server Action tunggal `createHouseholdAction` (`"use server"`).
  - [`components/create-household-form.tsx`](../src/features/households/components/create-household-form.tsx): Form React 19 `useActionState` dengan `idempotencyKey` per render server, inline error feedback, dan pencegahan klik ganda.
- **App Router Pages:**
  - [`src/app/(onboarding)/onboarding/page.tsx`](../src/app/(onboarding)/onboarding/page.tsx): Halaman onboarding terautentikasi (form buat kos baru + informasi *read-only* bahwa fitur undangan diaktifkan pada Phase 2D).
  - [`src/app/(dashboard)/h/[householdId]/layout.tsx`](../src/app/(dashboard)/h/%5BhouseholdId%5D/layout.tsx), [`page.tsx`](../src/app/(dashboard)/h/%5BhouseholdId%5D/page.tsx), [`loading.tsx`](../src/app/(dashboard)/h/%5BhouseholdId%5D/loading.tsx), dan [`error.tsx`](../src/app/(dashboard)/h/%5BhouseholdId%5D/error.tsx): Halaman konteks URL-first terverifikasi (tanpa multi-household switcher maupun modul pengeluaran/pelunasan/piket/dashboard bisnis).

---

## 2. Daftar File yang Berubah (Terhadap Baseline Git `main`)

**Diubah:**
- [`src/lib/supabase/rpc.ts`](../src/lib/supabase/rpc.ts)
- [`src/app/(onboarding)/onboarding/page.tsx`](../src/app/(onboarding)/onboarding/page.tsx)
- [`tests/unit/supabase-rpc-mappers.test.ts`](../tests/unit/supabase-rpc-mappers.test.ts)

**Baru:**
- [`src/features/households/constants.ts`](../src/features/households/constants.ts)
- [`src/features/households/schemas.ts`](../src/features/households/schemas.ts)
- [`src/features/households/errors.ts`](../src/features/households/errors.ts)
- [`src/features/households/idempotency.ts`](../src/features/households/idempotency.ts)
- [`src/features/households/service.ts`](../src/features/households/service.ts)
- [`src/features/households/queries.ts`](../src/features/households/queries.ts)
- [`src/features/households/actions.ts`](../src/features/households/actions.ts)
- [`src/features/households/components/create-household-form.tsx`](../src/features/households/components/create-household-form.tsx)
- [`src/app/(dashboard)/h/[householdId]/layout.tsx`](../src/app/(dashboard)/h/%5BhouseholdId%5D/layout.tsx)
- [`src/app/(dashboard)/h/[householdId]/page.tsx`](../src/app/(dashboard)/h/%5BhouseholdId%5D/page.tsx)
- [`src/app/(dashboard)/h/[householdId]/loading.tsx`](../src/app/(dashboard)/h/%5BhouseholdId%5D/loading.tsx)
- [`src/app/(dashboard)/h/[householdId]/error.tsx`](../src/app/(dashboard)/h/%5BhouseholdId%5D/error.tsx)
- [`tests/unit/household-schemas-and-idempotency.test.ts`](../tests/unit/household-schemas-and-idempotency.test.ts)
- [`tests/unit/household-queries-and-actions.test.ts`](../tests/unit/household-queries-and-actions.test.ts)
- [`tests/integration/phase2c-household-onboarding.integration.test.ts`](../tests/integration/phase2c-household-onboarding.integration.test.ts)
- `docs/PHASE2C_COMPLETION_REPORT.md` (dokumen ini)

---

## 3. Alur Onboarding

1. Pengguna anonim yang membuka `/onboarding` atau `/h/[householdId]` dialihkan oleh middleware ke `/login?next=<path>` (`307`).
2. Setelah login, `getOnboardingPageData()` memverifikasi sesi melalui `supabase.auth.getUser()` dan membaca keanggotaan aktif:
   - Jika pengguna **belum** memiliki household aktif, halaman menampilkan form pembuatan kos (tidak pernah membuat household otomatis).
   - Jika pengguna **sudah** memiliki household aktif (dan tidak membuka `/onboarding?mode=create` atau membawa `?error=`), pengguna diarahkan ke `/h/[preferredHouseholdId]`, dengan `profile_sensitive_details.active_household_id` hanya sebagai preferensi navigasi.
3. Saat form disubmit, `createHouseholdAction`:
   - Memverifikasi ulang `getUser()` di server (sesi berakhir -> redirect ke `/login?next=%2Fonboarding%3Fmode%3Dcreate&reason=session_expired`).
   - Memvalidasi payload dengan Zod 4 (`createHouseholdSchema`).
   - Menjalankan `executeCreateHouseholdForUser()` (lock per `userId`, cache `idempotencyKey`, dan cek duplikasi household aktif milik user).
   - Memanggil RPC atomik `public.create_household_with_admin` (membuat `households`, `household_members` dengan role `'admin'` status `'active'`, preferensi `active_household_id`, dan `audit_logs` `'household.created'`).
   - Menyinkronkan preferensi `active_household_id` lalu redirect ke `/h/[householdId]?created=1`.
4. Rute `/h/[householdId]` memvalidasi format UUID, memverifikasi `getUser()`, lalu memastikan pengguna memiliki baris `active` di `household_members` untuk `householdId` pada URL di bawah RLS. Bila tidak valid atau milik orang lain, diarahkan ke `/onboarding?error=household_access_denied`.

---

## 4. Bukti Integrasi Supabase (`rmczgjbaeozflinrbgrk`)

- Fungsi live `public.create_household_with_admin` diinspeksi langsung melalui `pg_proc` (`SECURITY DEFINER`, `SET search_path TO ''`, memvalidasi `auth.uid()`, `INVALID_HOUSEHOLD_NAME`, `INVALID_TIMEZONE`, menetapkan `created_by = auth.uid()`, role `'admin'`, status `'active'`, serta mencatat `audit_logs`).
- Integration test live [`phase2c-household-onboarding.integration.test.ts`](../tests/integration/phase2c-household-onboarding.integration.test.ts) lulus **3/3**:
  - `anonClient` ditolak `42501` pada RPC maupun `INSERT` langsung.
  - Double-submit paralel (`Promise.all`) dan retry segera tanpa `idempotencyKey` menghasilkan **tepat 1** baris `households`, **tepat 1** baris `household_members` (`admin`, `active`, `left_at: null`), dan **tepat 1** baris `audit_logs` (`household.created`).
  - Upaya manipulasi `created_by` dan `role` langsung ditolak (`42501` / `IMMUTABLE_HOUSEHOLD_IDENTITY`); input tidak valid ditolak DB (`INVALID_HOUSEHOLD_NAME`, `INVALID_TIMEZONE`, `23514`); pengguna household lain (`Eka`) menerima `0` baris pada seluruh tabel terkait.

---

## 5. Pengujian & Hasil Verifikasi

| Pemeriksaan | Hasil |
| --- | --- |
| `npm.cmd run typecheck` | Lulus (Exit `0`) |
| `npm.cmd test` (unit) | Lulus — **14 file / 94 test** (termasuk 12 test baru Phase 2C) |
| `npm.cmd run test:integration` (live Supabase) | Lulus — **4 file / 27 test** (17 Phase 1/1.1 + 3 Phase 2A + 4 Phase 2B + 3 Phase 2C) |
| `npm.cmd run lint` | Lulus (Exit `0`, 0 error, 0 warning) |
| `npm.cmd run build` | Lulus (`Next.js 15.5.31`, `/onboarding` `2.96 kB`, `/h/[householdId]` `142 B`, Middleware `121 kB`) |
| Secret scan `.next/static` | `SECRET_SCAN_CLEAN` |
| HTTP Probe — Guest `/onboarding` | `307` -> `/login?next=%2Fonboarding` |
| HTTP Probe — Guest `/h/[id]` | `307` -> `/login?next=%2Fh%2F[id]` |
| HTTP Probe — Auth `/onboarding` (punya kos) | `200` (streamed `NEXT_REDIRECT` ke `/h/[id]` karena boundary `loading.tsx`) |
| HTTP Probe — Auth `/onboarding?mode=create` | `200 OK` (merender form `Buat Kelompok Kos`, pilihan timezone, catatan Phase 2D, tanpa kebocoran secret) |
| HTTP Probe — Auth `/h/[ownId]` | `200 OK` (merender nama kos, badge `Admin Aktif`, konteks `/h/[ownId]`, tanpa kebocoran secret) |
| HTTP Probe — Auth `/h/[foreignId]` (lintas kos) | `200` (streamed `NEXT_REDIRECT` ke `/onboarding?error=household_access_denied`) |

---

## 6. Security Review Phase 2C

- **Auth & SSR:** Seluruh query/mutasi memverifikasi identitas via `supabase.auth.getUser()`; tidak ada `getSession()`, `user_metadata`, `localStorage`, maupun `service_role` key di browser.
- **Role & Ownership Integrity:** `createHouseholdAction` hanya mengirim `name`, `description`, `address`, `timezone` ke RPC `create_household_with_admin`; `created_by` dan `role = 'admin'` ditetapkan murni oleh PostgreSQL.
- **Isolasi Server Action:** Helper internal `executeCreateHouseholdForUser` dipisahkan ke `src/features/households/service.ts` (tanpa `"use server"`).
- **URL-First Context:** `active_household_id` hanya digunakan sebagai preferensi navigasi; akses `/h/[householdId]` selalu diverifikasi langsung terhadap `household_members` aktif untuk ID di URL.
- **Error Scrubbing:** Seluruh error internal PostgreSQL/PostgREST dibersihkan oleh `mapHouseholdDbError`.

---

## 7. Risiko yang Tersisa

1. **~~Deduplikasi Lintas-Instance Tanpa Unique DB Constraint~~ (RESOLVED via `00009`):** Temuan audit `IDEM-01..05` telah dituntaskan melalui migrasi maju [`00009_household_creation_idempotency.sql`](../supabase/migrations/00009_household_creation_idempotency.sql) (`private.household_creation_idempotency`, `pg_advisory_xact_lock` per user, payload fingerprint SHA-256 deterministik, duplicate suppression 60 detik berbasis `pg_catalog.now()`, dan uji konkurensi **2 proses OS Node.js terpisah**). Lihat rincian lengkap pada [`PHASE2C_IDEMPOTENCY_REMEDIATION_REPORT.md`](./PHASE2C_IDEMPOTENCY_REMEDIATION_REPORT.md).
2. **Streamed Redirect pada `loading.tsx`:** Karena `(onboarding)/onboarding/loading.tsx` dan `(dashboard)/h/[householdId]/loading.tsx` mengaktifkan React Suspense streaming, `redirect()` di Server Component mengirimkan respons HTTP `200` dengan payload `NEXT_REDIRECT` (terverifikasi aman dari kebocoran data dengan `Cache-Control: private, no-cache, no-store, max-age=0, must-revalidate`, namun bukan status HTTP `307` pada level header).
3. **Risiko Residual Umum:** `auth_leaked_password_protection` di Dashboard Supabase Auth dan risiko residual arsitektur tetap mengacu pada [`SECURITY_REVIEW.md`](./SECURITY_REVIEW.md).

---

## 8. Status Migration

- Migrasi maju **`00009_household_creation_idempotency.sql`** telah diterapkan dan diverifikasi pada `rmczgjbaeozflinrbgrk` (version `20261227034448`).
- Seluruh migrasi **`00001`–`00008`** tetap utuh dan tidak dimodifikasi.

---

## 9. Status Git Baseline

- Repository Git diinisialisasi aman di branch `main` **sebelum** perubahan kode Phase 2C dilakukan.
- `.gitignore` terverifikasi mengabaikan `.env.local`, `/node_modules`, `/.next/`, dan `*.tsbuildinfo` (zero secret ter-stage).
- Baseline commit pre-Phase 2C: **`chore: establish baseline pre-Phase 2C (Phases 0-2B verified)`** (125 file, `26.293` insertions).
