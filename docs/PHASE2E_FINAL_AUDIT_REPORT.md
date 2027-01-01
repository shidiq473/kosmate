# KosMate — Phase 2E Final Security & Architecture Audit Report
## Multi-Household URL Context

**Tanggal Audit:** 27 Desember 2026  
**Mode Audit:** `READ-ONLY FINAL SECURITY & ARCHITECTURE AUDIT` (nol perubahan kode aplikasi, nol perubahan test, nol perubahan database/migration)  
**Target Proyek Supabase:** `kosmate` (`rmczgjbaeozflinrbgrk`) — PostgreSQL `17.12.0.012`, region `ap-southeast-1`  
**Baseline Git:** Commit `43ddc8a` (`chore: establish baseline pre-Phase 2C (Phases 0-2B verified)`)  
**Status Sebelumnya:** `READY FOR REVIEW`  
**Status Akhir Audit:** **`CONDITIONALLY READY`**

---

## Ringkasan Eksekutif

Audit dilakukan secara langsung terhadap kode sumber aktual, konfigurasi Next.js, riwayat Git, berkas test unit & integration, serta katalog database PostgreSQL live (query read-only). Laporan penyelesaian (`docs/PHASE2E_COMPLETION_REPORT.md`) tidak diperlakukan sebagai bukti tunggal.

| Kategori | Jumlah | ID Temuan |
| --- | :---: | --- |
| **CRITICAL** | `0` | — |
| **HIGH** | `0` | — |
| **MEDIUM** | `1` | `AUD-2E-01` |
| **LOW** | `4` | `AUD-2E-02`, `AUD-2E-03`, `AUD-2E-04`, `AUD-2E-05` |
| **NOT VERIFIED** | `3` | `NV-2E-01`, `NV-2E-02`, `NV-2E-03` |

**Alasan Status `CONDITIONALLY READY`:**  
Seluruh pemeriksaan keamanan kritis — otorisasi URL-first pada boundary layout, pencegahan IDOR, non-otoritas `active_household_id`, RLS PostgreSQL aktif pada seluruh tabel, pencabutan hak `UPDATE (user_id)` pada `profile_sensitive_details`, serta ketiadaan `service_role` dan `getSession()` di kode aplikasi — **terbukti solid tanpa celah `CRITICAL` maupun `HIGH`**. Status ditahan pada `CONDITIONALLY READY` karena terdapat temuan non-kritis (`1 MEDIUM`, `4 LOW`) dan `3` skenario pengujian yang belum memiliki cakupan test otomatis di repositori (`NOT VERIFIED`).

---

## 1. URL Authorization & IDOR

### 1.1 Verifikasi Komponen & Jalur Eksekusi

1. **`HouseholdLayout`** — `src/app/(dashboard)/h/[householdId]/layout.tsx:11-29`
   - Catatan jalur fisik App Router: berada di dalam route group `(dashboard)`.
   - Menetapkan `export const dynamic = "force-dynamic"` (`baris 11`).
   - Melakukan `const { householdId } = await params;` (`baris 22`) lalu `await getVerifiedHouseholdShellData(householdId)` (`baris 23`) **sebelum** merender `children` maupun `<Suspense>` boundary `loading.tsx`.
2. **`getVerifiedHouseholdContext`** (`src/features/households/queries.ts:227-298`) & **`getVerifiedHouseholdShellData`** (`src/features/households/queries.ts:304-338`)
   - Validasi format UUID via `householdIdParamSchema` (`z.uuid()` di `src/features/households/schemas.ts:17-19`) pada `queries.ts:230-233`; input non-UUID langsung di-redirect ke `/onboarding?error=household_access_denied` sebelum menyentuh PostgreSQL.
   - Verifikasi identitas server via `supabase.auth.getUser()` (`queries.ts:237-245`); guest atau sesi kedaluwarsa di-redirect ke `/login?next=%2Fh%2F<householdId>&reason=session_expired` (juga dijaga di lapisan terdepan oleh `src/middleware.ts` + `src/lib/supabase/middleware.ts:96, 110-122` karena `PROTECTED_PATH_PREFIXES` memuat `"/h"` dan `"/dashboard"` di `src/features/auth/constants.ts:3-9`).
   - Mengambil `household_members` dengan filter `.eq("household_id", householdId).eq("user_id", user.id).eq("status", "active").maybeSingle()` dan `households` dengan `.eq("id", householdId).maybeSingle()` (`queries.ts:253-265`), keduanya tunduk pada policy RLS `hm_select_member` dan `households_select_member` (`private.is_household_member`).
   - *Fail-closed*: bila salah satu baris tidak ada (`queries.ts:273-275`), langsung `redirect("/onboarding?error=household_access_denied")`.
   - `getVerifiedHouseholdShellData` memeriksa ulang keberadaan `context.household.id` di dalam `activeHouseholds` (`queries.ts:322-326`).
   - **Bukti `active_household_id` BUKAN sumber otorisasi:** `getVerifiedHouseholdContext` tidak pernah membaca `profile_sensitive_details.active_household_id`. `getVerifiedHouseholdShellData` baru membacanya *setelah* keanggotaan URL lolos verifikasi (`queries.ts:311-315, 328-331`) semata untuk menghitung `preferredHouseholdId`.
3. **`switchHouseholdAction`** (`src/features/households/actions.ts:83-115`) & **`executeSwitchHouseholdForUser`** (`src/features/households/service.ts:112-191`)
   - Memverifikasi user via `supabase.auth.getUser()` (`actions.ts:85-92`); `user.id` murni dari JWT terverifikasi, bukan dari `formData`.
   - Memvalidasi `targetHouseholdId` (`z.uuid()`) dan membersihkan `subpath` lewat `sanitizeHouseholdSubpath` (`schemas.ts:156-162`, `constants.ts:21-22, 58-71`), yang hanya mengizinkan `""` atau `"/members"`.
   - Memverifikasi baris `household_members` (`status = 'active'`) dan `households` di bawah RLS (`service.ts:117-138`), ditambah guard level database `trg_psd_guard` (`FORBIDDEN_ACTIVE_HOUSEHOLD`).
4. **Query & Server Action Household Lainnya**
   - `createHouseholdAction` (`src/features/households/actions.ts:31-76`) -> `executeCreateHouseholdForUser` (`service.ts:36-103`) -> RPC `public.create_household_with_admin`: hanya membaca `name`, `timezone`, `address`, `description`, dan `idempotencyKey`; field manipulatif `user_id`, `created_by`, dan `role` diabaikan.
   - `getHouseholdMembersAndInvitationsPageData` (`src/features/households/invitation-queries.ts:72-129`): memanggil `getVerifiedHouseholdContext(rawHouseholdId)`, mengambil direktori termask via `rpcGetHouseholdMemberDirectory`, dan hanya membaca `household_invitations` (tanpa kolom `token_hash`/`code_hash`) apabila `context.membership.role === "admin"` (`baris 91-99`), didukung policy RLS `inv_select_admin` (`private.is_household_admin`).
   - `createHouseholdInvitationAction`, `revokeHouseholdInvitationAction`, `acceptInvitationAction` (`src/features/households/invitation-actions.ts:37-176`): seluruhnya memverifikasi `supabase.auth.getUser()`, memvalidasi payload via Zod, tidak mempercayai `user_id`/`role` (maupun `household_id` pada accept), dan mendelegasikan otorisasi/locking ke RPC PostgreSQL (`00005` & `00010`).

### 1.2 Evaluasi 6 Skenario Konseptual & Test

| Skenario | Hasil Evaluasi | Mekanisme Pengaman |
| --- | :---: | --- |
| Guest mengakses `/h/[householdId]` | **TERBLOKIR** | `middleware.ts` (`307` ke `/login?next=...`) + `getUser()` di `queries.ts:237-245` |
| Foreign user mengakses `/h/[householdId]` | **TERBLOKIR** | RLS `hm_select_member` / `households_select_member` + redirect `queries.ts:273-275` |
| Ex-member (`inactive`) mengakses `/h/[householdId]` | **TERBLOKIR** | Filter `.eq("status", "active")` + RLS + `deactivate_or_leave_member` mereset `active_household_id` |
| Manipulasi `householdId` di URL / FormData | **TERBLOKIR** | `householdIdParamSchema` (`z.uuid()`) + verifikasi membership aktif di bawah RLS |
| Manipulasi `role` / `user_id` di payload | **TERBLOKIR** | Skema Zod mengabaikan field tak dikenal; `user.id` dari `getUser()`; `role` hanya dari DB/RPC |
| Subpath tak diizinkan (switch / URL langsung) | **TERBLOKIR / DISANITASI** | `sanitizeHouseholdSubpath` hanya meloloskan `""` atau `"/members"`; rute `/h/[id]/*` tetap dilindungi `HouseholdLayout` |

---

## 2. Cross-Household Data Isolation

- **Database & Query Scoping:** Seluruh query pada `/h/[householdId]/*` dibatasi oleh `householdId` hasil verifikasi URL dan ditegakkan oleh RLS PostgreSQL pada `households`, `household_members`, `household_invitations`, dan `profile_sensitive_details`. Halaman global `/account/profile` (`src/features/profile/queries.ts:35-89`) tidak membaca maupun merender `active_household_id` ataupun tabel household mana pun.
- **Ketiadaan Cache Server Lintas-Request:** Pencarian `unstable_cache` di seluruh `src/**/*.ts,*.tsx` menghasilkan **`0` kecocokan**. `src/features/households/idempotency.ts` hanya menyimpan optimasi replay pembuatan household dengan kunci `(userId, idempotencyKey) -> { payloadFingerprint, householdId }`, bukan cache data household untuk pembacaan.
- **Independensi Dua Tab Browser:** Otorisasi dan mutasi selalu bergantung pada URL `/h/[householdId]` tab bersangkutan dan hidden input `householdId` yang diverifikasi ulang di server terhadap `auth.uid()`, bukan pada `active_household_id`.
- **Kebocoran via Error, Redirect, Loading, atau Metadata:**
  - `metadata` pada `src/app/(dashboard)/h/[householdId]/page.tsx:14-18` dan `members/page.tsx:15-19` bersifat statis generik tanpa nama/ID household.
  - `h/[householdId]/loading.tsx` dan `members/loading.tsx` hanya merender `<Skeleton>` murni dan hanya tercapai setelah `layout.tsx` lolos verifikasi.
  - `h/[householdId]/error.tsx` dan `members/error.tsx` hanya menampilkan pesan generik ter-sanitasi tanpa stack trace atau detail SQL.
  - Redirect penolakan selalu memakai query string statis `?error=household_access_denied` tanpa memantulkan ID atau nama household target.
- **Evaluasi Melampaui `key={currentHousehold.id}`:**
  - Pada `layout.tsx`, `HouseholdSwitcher` (`baris 52, 124`), `HouseholdNavLinks` (`baris 64, 159`), dan `<main key={currentHousehold.id}>` (`baris 150`) diberi `key` berdasarkan `householdId` aktif.
  - Isolasi sesungguhnya tetap berada di server (SSR + RLS + validasi server-side `householdId`), bukan semata React `key`. Namun demikian, `CreateInvitationForm` (`members/page.tsx:175`) tidak memiliki `key` lokal tersendiri (lihat `AUD-2E-05`), dan belum ada test DOM/Playwright yang menguji reset state client secara runtime (lihat `NV-2E-02`).

---

## 3. Switching & Preference Concurrency

- **Alasan `UPDATE (active_household_id)` + Fallback `INSERT`:** Diperiksa langsung via `information_schema.column_privileges` pada database live — role `authenticated` hanya diberi hak `UPDATE` pada kolom `(active_household_id, payment_info, payment_info_visibility, phone, phone_visibility)` dan **tidak** pada `user_id`, `created_at`, maupun `updated_at` sesuai migrasi `00008`. Pendekatan `UPDATE`-then-`INSERT` pada `src/features/households/service.ts:149-166` menjaga prinsip *least-privilege* (berbeda dari `UPSERT` yang gagal `42501`).
- **Race Condition pada Jalur Fallback `INSERT`:** Jika baris `profile_sensitive_details` belum ada dan dua request switch masuk bersamaan, keduanya mendapat `updatedRows.length === 0`, lalu keduanya mencoba `INSERT` pada primary key `user_id`. Request kedua gagal dengan `SQLSTATE 23505` (`unique_violation`). Karena kode hanya menangani `FORBIDDEN_ACTIVE_HOUSEHOLD` dan `42501`, error `23505` dikembalikan sebagai `{ ok: false, reason: "error" }` yang kemudian dialihkan oleh `switchHouseholdAction` (`actions.ts:109-111`) ke `/onboarding?error=household_access_denied` (lihat `AUD-2E-01` dan `AUD-2E-04`).
- **Keamanan TOCTOU antara `SELECT` Membership dan `UPDATE` Preferensi:** Aman. Trigger live `trg_psd_guard` (`private.trg_guard_profiles_and_privacy()`, `tgenabled = 'O'`) memeriksa ulang `EXISTS (SELECT 1 FROM public.household_members WHERE household_id = NEW.active_household_id AND user_id = NEW.user_id AND status = 'active')` secara atomik di dalam transaksi `UPDATE`/`INSERT` dan melempar `FORBIDDEN_ACTIVE_HOUSEHOLD`, yang ditangkap pada `service.ts:170-175`.
- **Perilaku Dua Tab Saat Switching Bersamaan:** Pada jalur normal (baris sudah ada), PostgreSQL menserialisasi dua `UPDATE` dengan row lock pada `user_id` (*last-writer-wins*). Efeknya hanya mengubah preferensi navigasi awal `/dashboard`, tanpa memengaruhi otorisasi tab mana pun.
- **Preferensi Stale & Defensive Healing:**
  - `deactivate_or_leave_member` (`00005`) mereset `active_household_id = NULL` secara atomik di database saat anggota keluar/dinonaktifkan.
  - `executeSwitchHouseholdForUser` (`service.ts:140-144`) hanya membersihkan `active_household_id` bila `.eq("active_household_id", input.targetHouseholdId)` cocok — percobaan switch ke household asing **tidak** menghapus preferensi valid pengguna.
  - `getOnboardingPageData` (`queries.ts:200-207`) melakukan fallback di memori tanpa menulis ke DB.
  - `resolveAuthenticatedEntryDestination` (`queries.ts:149-154`) melakukan `UPDATE` (*write-on-GET*) saat `savedPreference` basi (lihat `AUD-2E-03`).

---

## 4. Cache, SSR & Middleware

- **`force-dynamic`:** Terpasang eksplisit pada `src/app/dashboard/page.tsx:4`, `src/app/(onboarding)/onboarding/page.tsx:20`, `src/app/join/page.tsx:24`, `src/app/(dashboard)/h/[householdId]/layout.tsx:11`, dan `src/app/(dashboard)/h/[householdId]/page.tsx:12`. Halaman `src/app/(dashboard)/h/[householdId]/members/page.tsx` belum mendeklarasikan `export const dynamic = "force-dynamic"` sendiri, meski saat ini tetap dinamis karena mewarisi `layout.tsx` dan memanggil `cookies()` (lihat `AUD-2E-02`).
- **Next.js 15 Config (`next.config.ts`):** Memakai `reactStrictMode: true` dan `poweredByHeader: false`; tidak mengubah `experimental.staleTimes`, sehingga mempertahankan default Next.js 15 (`staleTimes.dynamic = 0`).
- **Supabase SSR & Middleware (`src/middleware.ts`, `src/lib/supabase/middleware.ts`, `src/lib/supabase/server.ts`):**
  - `updateSupabaseSession` memverifikasi sesi via `supabase.auth.getUser()` (`middleware.ts:96`).
  - Mutasi cookie sesi yang disegarkan diterapkan ke response redirect/next melalui `applySessionMutations` (`baris 43-51`).
  - Cookie auth kedaluwarsa dihapus melalui `clearStaleAuthCookies` (`baris 53-63`) disertai `Cache-Control: private, no-cache, no-store, must-revalidate, max-age=0`, `Pragma: no-cache`, dan `Expires: 0`.
  - Parameter `?next=` disanitasi melalui `sanitizeNextPath` (`src/features/auth/redirect.ts:65-107`) untuk mencegah open redirect dan auth loop.
- **Request-Scoped Data & Revalidation:**
  - Terjadi pemanggilan ganda `supabase.auth.getUser()` serta query duplikat `profiles`/`household_members`/`households` antara `layout.tsx` dan child `page.tsx` / `members/page.tsx` dalam satu SSR request (tidak menimbulkan celah keamanan, hanya overhead latensi — lihat `AUD-2E-02`).
  - `switchHouseholdAction` (`actions.ts:113`) memanggil `revalidatePath(result.destinationPath)` (cakupan `page`), bukan `revalidatePath("/h", "layout")` atau path household asal.

---

## 5. Test Coverage Matrix

Berdasarkan pembacaan langsung berkas di `tests/` (serta pencarian `getVerifiedHouseholdShellData` dan `revalidatePath` di seluruh `tests/`):

| # | Skenario | Status | Bukti File & Baris |
| :---: | --- | :---: | --- |
| 1 | Foreign household | **VERIFIED** | `tests/unit/multi-household-context.test.ts:288-293`; `tests/unit/household-queries-and-actions.test.ts:233-235`; `tests/integration/phase2e-multi-household-context.integration.test.ts:196, 202, 274-281, 290-294, 364-368`; `tests/integration/phase1-rls-and-rpc.integration.test.ts` |
| 2 | Ex-member | **VERIFIED** | `tests/unit/multi-household-context.test.ts:217-223, 241-255, 288-293`; `tests/integration/phase2e-multi-household-context.integration.test.ts:205-295` |
| 3 | Manipulated household ID | **VERIFIED** | `tests/unit/household-queries-and-actions.test.ts:217-219, 297-299`; `tests/unit/multi-household-context.test.ts:234, 284-286`; `tests/unit/invitation-queries-and-actions.test.ts:311-313`; UUID asing live di `phase2e` |
| 4 | Multi-household dengan role berbeda | **VERIFIED** | `tests/unit/multi-household-context.test.ts:199-216, 247-250, 310-317`; `tests/integration/phase2e-multi-household-context.integration.test.ts:125-165, 192-203, 327-361` |
| 5 | Dua tab berbeda household | **VERIFIED** *(level server/DB & query)* | `tests/unit/multi-household-context.test.ts:295-318`; `tests/integration/phase2e-multi-household-context.integration.test.ts:97-99, 297-362` (memakai dua client sesi independen `aniTab1` & `aniTab2`; belum E2E browser) |
| 6 | Concurrent preference updates | **NOT VERIFIED** | Lihat `NV-2E-01` — `phase2e` baris `299-318` menjalankan `executeSwitchHouseholdForUser` secara berurutan, bukan paralel (`Promise.all` / multi-proses), dan belum menguji race fallback `INSERT` `23505` |
| 7 | Stale data setelah switching | **NOT VERIFIED** *(level UI/DOM & Router Cache)* | Lihat `NV-2E-02` — direktori `tests/e2e/` hanya berisi `.gitkeep`; belum ada test JSDOM/Playwright untuk verifikasi reset state client & cache UI saat soft navigation |
| 8 | Direct URL access | **PARTIALLY VERIFIED / NOT VERIFIED** *(guard komposit layout)* | Lihat `NV-2E-03` — `middleware` & `getVerifiedHouseholdContext` teruji (`auth-schemas-and-redirect.test.ts:57-61`, `auth-middleware-and-callbacks.test.ts:138-150`, `household-queries-and-actions.test.ts:216-255`), tetapi `getVerifiedHouseholdShellData` (`queries.ts:304-338`) memiliki `0` pemanggilan di seluruh `tests/` dan tidak ada test HTTP/E2E persisten di repositori |
| 9 | Regression Phase 1 sampai Phase 2D | **VERIFIED** | Dilaporkan lulus 17 file unit / 113 test dan 6 file integration / 41 test pada `PHASE2E_COMPLETION_REPORT.md` (tidak dijalankan ulang dalam audit read-only ini); perubahan `.ilike("name", name)` pada `tests/integration/phase2c-household-onboarding.integration.test.ts:457` diverifikasi langsung dan tepat menangani normalisasi case-insensitive pemenang race 2 proses tanpa melemahkan invariant Phase 2C |

---

## 6. Migration & Security Regression

Bukti empiris dari pemeriksaan Git, pemindaian kode sumber, dan katalog PostgreSQL live (`rmczgjbaeozflinrbgrk`):

- **Integritas Migration `00001`–`00010`:**
  - `git diff --name-status 43ddc8a -- supabase/migrations` mengembalikan **output kosong** — tidak ada perubahan pada `00001`–`00008`.
  - Seluruh 10 migrasi (`00001` s.d. `00010_household_invitation_rpcs_and_guards` versi `20261227040852`) terkonfirmasi di `supabase_migrations.schema_migrations` dan berkas lokal cocok (tidak ada `00011`).
- **Ketiadaan `service_role` di `src/`:** Pemindaian `SERVICE_ROLE|service_role` pada seluruh `src/**/*.ts,*.tsx` menghasilkan **`0` kecocokan**. `src/lib/env.ts` dan `src/lib/supabase/client.ts` hanya membaca `NEXT_PUBLIC_SUPABASE_URL` dan `NEXT_PUBLIC_SUPABASE_ANON_KEY`.
- **Ketiadaan `getSession()` sebagai Pemeriksaan Auth:** Pemindaian `getSession` pada `src/**/*.ts,*.tsx` hanya menemukan `5` baris komentar JSDoc/penjelasan larangan (`src/features/auth/queries.ts:18`, `src/features/households/queries.ts:163`, `src/features/profile/queries.ts:30`, `src/lib/supabase/middleware.ts:26, 93`). Seluruh kode eksekusi memakai `supabase.auth.getUser()`.
- **Status RLS, Grants & Triggers Live:**
  - `relrowsecurity = true` aktif pada seluruh **11 tabel `public`** (`audit_logs`, `chore_assignments`, `chores`, `expense_shares`, `expenses`, `household_invitations`, `household_members`, `households`, `profile_sensitive_details`, `profiles`, `settlements`) **dan** `private.household_creation_idempotency`.
  - Role `anon` memiliki **`0` table grants** pada `households`, `household_members`, `household_invitations`, dan `profile_sensitive_details`.
  - Role `authenticated` pada `profile_sensitive_details` hanya memiliki `UPDATE` pada `(active_household_id, payment_info, payment_info_visibility, phone, phone_visibility)` (kolom sistem `user_id`, `created_at`, `updated_at` tetap terkunci).
  - Trigger `trg_psd_guard` (`private.trg_guard_profiles_and_privacy`, `tgenabled = 'O'`) dan `trg_psd_updated_at` (`tgenabled = 'O'`) aktif dan tidak dimodifikasi.
  - Seluruh 9 policy RLS pada 4 tabel inti (`inv_insert_admin`, `inv_select_admin`, `inv_update_admin`, `hm_select_member`, `households_select_member`, `households_update_admin`, `psd_insert_self`, `psd_select_self`, `psd_update_self`) utuh dan memakai `SELECT` sub-query untuk `auth.uid()` / helper `private.*`.
- **Regresi Phase 2A–2D:** `updateProfilePrivacyAction` (`src/features/profile/actions.ts:112-125`) tidak menyertakan/menimpa `active_household_id`; `/account/profile` tetap global; `/join` tetap menetapkan `referrer: "no-referrer"` (`src/app/join/page.tsx:30`) dan hashing SHA-256 server-side.

---

## 7. Daftar Temuan Lengkap Berdasarkan Kategori

### CRITICAL
*Tidak ada temuan.*

### HIGH
*Tidak ada temuan.*

### MEDIUM

#### `AUD-2E-01` — Race Condition `SQLSTATE 23505` pada Fallback `INSERT` di `executeSwitchHouseholdForUser`
1. **ID temuan:** `AUD-2E-01`
2. **Severity:** `MEDIUM`
3. **File dan lokasi kode:** `src/features/households/service.ts:151-181` (serta penanganan redirect pada `src/features/households/actions.ts:109-111`)
4. **Bukti aktual:**
   - Baris `151-155` menjalankan `UPDATE profile_sensitive_details SET active_household_id = ... WHERE user_id = ... RETURNING user_id`.
   - Bila `updatedRows.length === 0`, baris `158-166` menjalankan `INSERT INTO profile_sensitive_details (user_id, active_household_id)`.
   - Baris `168-180` hanya memetakan `FORBIDDEN_ACTIVE_HOUSEHOLD` dan `42501` ke `access_denied`; error `23505` (`unique_violation`) jatuh ke `{ ok: false, reason: "error" }`, yang kemudian diarahkan oleh `actions.ts:109-111` ke `/onboarding?error=household_access_denied`.
5. **Skenario eksploitasi atau kegagalan:** Pada akun yang belum memiliki baris `profile_sensitive_details` (misalnya akun anomali/hasil migrasi manual di luar trigger signup), dua request `switchHouseholdAction` paralel dari dua tab sama-sama membaca `0` baris pada `UPDATE`, lalu sama-sama menjalankan `INSERT`. Request kedua gagal dengan `23505` dan menampilkan pesan menyesatkan bahwa akses household ditolak.
6. **Dampak:** Tidak menyebabkan kebocoran data atau eskalasi hak akses, namun memicu *false-negative* penolakan akses saat konkurensi terjadi pada jalur fallback. (Mitigasi alami: pada signup normal, trigger `on_auth_user_created` sudah membuat baris awal sehingga jalur `INSERT` jarang tersentuh.)
7. **Rekomendasi perbaikan:** Tangkap `insertError?.code === "23505"` dan ulangi operasi `.update({ active_household_id: input.targetHouseholdId }).eq("user_id", userId)` satu kali, atau sediakan RPC kecil atomik untuk sinkronisasi preferensi navigasi.

---

### LOW

#### `AUD-2E-02` — `members/page.tsx` Tanpa Deklarasi `force-dynamic` Eksplisit, Duplikasi Query SSR, dan Cakupan `revalidatePath` Sempit
1. **ID temuan:** `AUD-2E-02`
2. **Severity:** `LOW`
3. **File dan lokasi kode:** `src/app/(dashboard)/h/[householdId]/members/page.tsx:1-51`; `src/app/(dashboard)/h/[householdId]/layout.tsx:23`; `src/app/(dashboard)/h/[householdId]/page.tsx:50`; `src/features/households/actions.ts:113`
4. **Bukti aktual:**
   - `members/page.tsx` tidak mencantumkan `export const dynamic = "force-dynamic"` (tidak seperti `layout.tsx:11` dan `h/[householdId]/page.tsx:12`).
   - Dalam satu SSR request, `layout.tsx` memanggil `getVerifiedHouseholdShellData(householdId)` (membuat client Supabase + `getUser()` + 5 query), lalu child page (`page.tsx:50` atau `members/page.tsx:51` via `invitation-queries.ts:75`) memanggil `getVerifiedHouseholdContext(householdId)` lagi (`getUser()` + 3 query).
   - `switchHouseholdAction` (`actions.ts:113`) hanya memanggil `revalidatePath(result.destinationPath)` (tipe default `"page"`), bukan `revalidatePath("/h", "layout")` maupun path household asal.
5. **Skenario eksploitasi atau kegagalan:** Refactor masa depan yang memindahkan `members/page.tsx` keluar dari layout ber-`force-dynamic` dapat kehilangan penandaan dinamis eksplisit. Duplikasi `getUser()` + query meningkatkan latensi SSR per navigasi (bukan celah keamanan).
6. **Dampak:** Overhead latensi & konsistensi konfigurasi caching yang kurang eksplisit antar-subhalaman.
7. **Rekomendasi perbaikan:** Tambahkan `export const dynamic = "force-dynamic"` pada `members/page.tsx` untuk konsistensi eksplisit, pertimbangkan deduplikasi request-scoped yang tetap aman (mis. meneruskan/membatasi dalam lifecycle request yang ketat), dan evaluasi `revalidatePath(result.destinationPath, "layout")` atau revalidasi path tujuan bila diperlukan pada modul bisnis nanti.

#### `AUD-2E-03` — *Write-on-GET* dan Pembaruan `updated_at` Saat Defensive Healing di `/dashboard`
1. **ID temuan:** `AUD-2E-03`
2. **Severity:** `LOW`
3. **File dan lokasi kode:** `src/features/households/queries.ts:149-154` (dipanggil oleh `src/app/dashboard/page.tsx:7`)
4. **Bukti aktual:**
   ```ts
   if (savedPreference && savedPreference !== preferredHouseholdId) {
     await supabase
       .from("profile_sensitive_details")
       .update({ active_household_id: preferredHouseholdId })
       .eq("user_id", user.id);
   }
   ```
   Trigger `trg_psd_updated_at` (`handle_updated_at`, `tgenabled = 'O'`) aktif pada `profile_sensitive_details`, sehingga setiap `UPDATE` turut mengubah kolom `updated_at`.
5. **Skenario eksploitasi atau kegagalan:** Request `GET /dashboard` (misalnya prefetch browser) yang menemui preferensi basi akan memicu operasi tulis database tanpa aksi eksplisit pengguna, serta mengubah timestamp `privacyUpdatedAt` yang ditampilkan pada halaman `/account/profile`.
6. **Dampak:** Tidak berdampak pada keamanan/otorisasi (karena nilai yang ditulis tetap berasal dari `resolvePreferredHouseholdId`), tetapi menimbulkan efek samping minor berupa perubahan timestamp `updated_at` privasi tanpa perubahan data privasi, dan kegagalan `UPDATE` tidak diperiksa.
7. **Rekomendasi perbaikan:** Pisahkan efek samping penulisan dari handler `GET` (atau abaikan `error` secara eksplisit disertai log aman non-PII) dan bila diperlukan pisahkan pelacakan waktu perubahan preferensi navigasi dari `updated_at` informasi privasi.

#### `AUD-2E-04` — `switchHouseholdAction` Menyamakan Error DB Transien dengan `household_access_denied`
1. **ID temuan:** `AUD-2E-04`
2. **Severity:** `LOW`
3. **File dan lokasi kode:** `src/features/households/actions.ts:109-111` & `src/features/households/service.ts:176-180`
4. **Bukti aktual:** `executeSwitchHouseholdForUser` sudah membedakan `reason: "access_denied"` dan `reason: "error"`, tetapi `switchHouseholdAction` menangani `!result.ok` dengan satu redirect yang sama: `redirect(HOUSEHOLD_ACCESS_DENIED_REDIRECT)`.
5. **Skenario eksploitasi atau kegagalan:** Gangguan jaringan/timeout PostgreSQL sementara atau error `23505` saat memperbarui preferensi membuat anggota aktif yang sah diarahkan ke `/onboarding?error=household_access_denied` dengan peringatan seolah-olah hak aksesnya dicabut.
6. **Dampak:** Degradasi UX & potensi kebingungan/tiket dukungan palsu saat terjadi error transien database. Tidak ada dampak keamanan atau kebocoran data.
7. **Rekomendasi perbaikan:** Bedakan redirect antara `result.reason === "access_denied"` (`?error=household_access_denied`) dan `result.reason === "error"` (mis. `?error=switch_failed` dengan pesan umum ramah pengguna tanpa detail SQL).

#### `AUD-2E-05` — Tautan Fallback `error.tsx` Kurang Tepat & `CreateInvitationForm` Tanpa `key` Lokal
1. **ID temuan:** `AUD-2E-05`
2. **Severity:** `LOW`
3. **File dan lokasi kode:** `src/app/(dashboard)/h/[householdId]/error.tsx:22-27`; `src/app/(dashboard)/h/[householdId]/members/error.tsx:23-28`; `src/app/(dashboard)/h/[householdId]/members/page.tsx:175`
4. **Bukti aktual:**
   - `h/[householdId]/error.tsx:23` mengarahkan ke `href="/onboarding?mode=create"` (bukan `?mode=switch`).
   - `members/error.tsx:24` mengarahkan ke `href="/onboarding"` tanpa `?mode=switch`; `getOnboardingPageData` (`queries.ts:205-207`) akan otomatis me-redirect kembali ke `preferredHouseholdId`.
   - `CreateInvitationForm` di `members/page.tsx:175` tidak membawa `key={context.household.id}` secara lokal (saat ini bergantung penuh pada `<main key={currentHousehold.id}>` di `layout.tsx:150`).
5. **Skenario eksploitasi atau kegagalan:** Bila household preferensi sedang memicu error pemuatan pada `/members`, tombol "Kembali ke Onboarding" dapat membentuk loop redirect kembali ke household bermasalah tersebut. Selain itu, bila suatu saat `<main>` di-refactor tanpa `key`, state `revealedInvitation` sekali-tampil pada `CreateInvitationForm` berisiko bertahan antar-household di sisi client.
6. **Dampak:** Risiko UX loop error pada pengguna multi-household dan ketergantungan implisit pada ancestor `key`.
7. **Rekomendasi perbaikan:** Ubah kedua tautan fallback `error.tsx` menjadi `/onboarding?mode=switch` dan tambahkan `key={context.household.id}` pada `<CreateInvitationForm />` sebagai *defense-in-depth*.

---

### NOT VERIFIED

#### `NV-2E-01` — Pengujian Konkurensi Update Preferensi & Race Fallback `INSERT` (`23505`)
1. **ID temuan:** `NV-2E-01`
2. **Severity:** `NOT VERIFIED`
3. **File dan lokasi kode:** `tests/integration/phase2e-multi-household-context.integration.test.ts:297-325`; `src/features/households/service.ts:151-166`
4. **Bukti aktual:** Skenario 3 di `phase2e` memanggil `executeSwitchHouseholdForUser` untuk `aniTab1` (`baris 299`) dan `aniTab2` (`baris 310`) secara **sekuensial** (`await` satu per satu), bukan paralel (`Promise.all` atau multi-proses). Tidak ada test unit maupun integration yang menyimulasikan `updatedRows.length === 0` dengan dua `INSERT` bersamaan.
5. **Skenario eksploitasi atau kegagalan:** Race condition pada jalur `INSERT` fallback (`AUD-2E-01`) atau anomali konkurensi *write* `active_household_id` antar-sesi/lintas-proses tidak terdeteksi oleh rangkaian test otomatis saat ini.
6. **Dampak:** Klaim ketahanan *concurrent preference updates* belum dapat diverifikasi berdasarkan bukti test otomatis.
7. **Rekomendasi perbaikan:** Tambahkan unit test untuk simulasi race `23505` pada `executeSwitchHouseholdForUser` serta integration test `Promise.all` (dan bila relevan dua worker proses) yang memverifikasi tidak ada error tak tertangani dan preferensi akhir selalu menunjuk salah satu household aktif valid.

#### `NV-2E-02` — Pengujian Otomatis Stale Client DOM State & Soft-Navigation Cache Setelah Switching
1. **ID temuan:** `NV-2E-02`
2. **Severity:** `NOT VERIFIED`
3. **File dan lokasi kode:** `tests/e2e/.gitkeep`; `src/app/(dashboard)/h/[householdId]/layout.tsx:149-154`; `src/features/households/components/household-switcher.tsx:168-205`
4. **Bukti aktual:** Direktori `tests/e2e/` hanya berisi `.gitkeep`. Reset state client saat berpindah household diverifikasi secara statis melalui keberadaan React `key={currentHousehold.id}`, namun tidak ada pengujian runtime browser/JSDOM (mis. Playwright/Testing Library) yang mengisi input/state di Household A, berpindah lewat `HouseholdSwitcher` ke Household B, lalu memastikan DOM/state/history browser tidak menampilkan sisa state Household A.
5. **Skenario eksploitasi atau kegagalan:** Regresi pada masa depan (mis. perpindahan `key`, komponen client stateful baru di luar `<main>`, atau perubahan `staleTimes`) tidak akan tertangkap otomatis oleh suite test saat ini.
6. **Dampak:** Isolasi *client-side* pasca-switching hanya terverifikasi secara arsitektural/statis, belum terverifikasi secara E2E di browser nyata.
7. **Rekomendasi perbaikan:** Tambahkan E2E Playwright (saat memasuki fase UI bisnis) yang menguji navigasi switching desktop & mobile antara Kos Alpha dan Kos Beta, termasuk form state reset dan tombol Back/Forward browser.

#### `NV-2E-03` — Cakupan Test Otomatis pada `getVerifiedHouseholdShellData` dan Uji HTTP/SSR Persisten
1. **ID temuan:** `NV-2E-03`
2. **Severity:** `NOT VERIFIED`
3. **File dan lokasi kode:** `src/features/households/queries.ts:304-338`; `src/app/(dashboard)/h/[householdId]/layout.tsx:23`; hasil pencarian `getVerifiedHouseholdShellData` di seluruh `tests/` = `0` baris
4. **Bukti aktual:** Test yang ada menguji `middleware`, `isProtectedPath`, dan `getVerifiedHouseholdContext`, namun fungsi boundary komposit `getVerifiedHouseholdShellData` yang benar-benar dipakai `HouseholdLayout` (termasuk verifikasi ulang `activeHouseholds.some(...)` pada `baris 322-326`) belum dipanggil oleh satu pun test unit atau integration. Probe HTTP live sebelumnya juga tidak tersimpan sebagai test suite otomatis yang dapat dijalankan ulang.
5. **Skenario eksploitasi atau kegagalan:** Perubahan pada `getVerifiedHouseholdShellData` (mis. filter `activeHouseholds`, penanganan error `privacyResult.error`, atau perilaku redirect sebelum Suspense) tidak otomatis teruji dalam `npm.cmd test` maupun `test:integration`.
6. **Dampak:** Jaminan regresi pada entry boundary utama `/h/[householdId]` masih bergantung pada pengujian manual/probe ad-hoc.
7. **Rekomendasi perbaikan:** Tambahkan unit test untuk `getVerifiedHouseholdShellData` (guest, UUID invalid, foreign/inactive, error DB pada `profile_sensitive_details`, serta ketidaksesuaian `activeHouseholds` vs `context.household.id`) dan pertimbangkan automated HTTP smoke test terhadap build produksi.

---

## 8. Kesimpulan & Keputusan Akhir

### Status Akhir: **`CONDITIONALLY READY`**

Implementasi **Phase 2E — Multi-Household URL Context** memenuhi prinsip keamanan inti KosMate:
- Nol celah `CRITICAL` dan nol celah `HIGH`.
- Seluruh kontrol otorisasi URL-first, RLS PostgreSQL (`00001`–`00010`), column-level privileges (`00008`), dan isolasi `active_household_id` sebagai preferensi non-otoritatif terbukti aktif langsung di kode dan database live `rmczgjbaeozflinrbgrk`.
- Tidak ada kebocoran `service_role` maupun penggunaan `getSession()` sebagai pemeriksaan autentikasi.

**Rekomendasi sebelum/bersamaan dengan tahap berikutnya:**
1. *(Prioritas pertama)* Tangani **`AUD-2E-01`** (retry `UPDATE` saat `23505` pada fallback `INSERT`) beserta **`AUD-2E-04`** (pisahkan pesan error transien dari `household_access_denied`).
2. *(Hardening ringan)* Selesaikan **`AUD-2E-02`** (`force-dynamic` eksplisit di `members/page.tsx`), **`AUD-2E-03`** (evaluasi *write-on-GET* `/dashboard`), dan **`AUD-2E-05`** (tautan `/onboarding?mode=switch` di `error.tsx` & `key` lokal `CreateInvitationForm`).
3. *(Penutupan bukti test)* Tutup **`NV-2E-01`** dan **`NV-2E-03`** lewat tambahan test unit/integration, serta jadwalkan **`NV-2E-02`** (E2E browser Playwright) pada cakupan pengujian UI berikutnya.

*Audit ini dijalankan sepenuhnya dalam mode read-only: tidak ada kode aplikasi, berkas test, migrasi SQL, konfigurasi Supabase, RLS, maupun grants yang diubah. Pengerjaan berhenti di sini menunggu keputusan pengguna.*
