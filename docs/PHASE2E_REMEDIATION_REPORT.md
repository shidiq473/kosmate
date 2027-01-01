# KosMate — Phase 2E Remediation Report (Final Approval Preparation)

**Tanggal:** 27 Desember 2026  
**Acuan Audit:** [`docs/PHASE2E_FINAL_AUDIT_REPORT.md`](./PHASE2E_FINAL_AUDIT_REPORT.md) (status awal: `CONDITIONALLY READY`)  
**Target Proyek Supabase:** `kosmate` (`rmczgjbaeozflinrbgrk`) — PostgreSQL `17.12.0.012`, region `ap-southeast-1`  
**Baseline Git:** Commit `43ddc8a` (`chore: establish baseline pre-Phase 2C (Phases 0-2B verified)`)  
**Status Akhir:** **`READY FOR FINAL REVIEW`** *(Seluruh temuan `AUD-2E-01`..`AUD-2E-05` dan celah verifikasi `NV-2E-01`..`NV-2E-03` telah ditangani; Phase 3 belum dimulai)*

---

## 1. Status Penyelesaian Setiap Temuan

| ID | Kategori Awal | Ringkasan Temuan | Status Akhir | Bukti Utama |
| --- | :---: | --- | :---: | --- |
| **`AUD-2E-01`** | `MEDIUM` | Race condition `SQLSTATE 23505` pada fallback `INSERT` di `executeSwitchHouseholdForUser` | **RESOLVED** | `isProfileSensitiveDetailsUserPkConflict()` + recovery `UPDATE (active_household_id)` khusus PK `(user_id)` di [`service.ts`](../src/features/households/service.ts); unit barrier race + live 2-process worker lulus |
| **`AUD-2E-02`** | `LOW` | Audit `force-dynamic`, duplikasi query SSR, dan cakupan `revalidatePath` | **RESOLVED** | `members/page.tsx` dikonfirmasi otomatis dinamis (`ƒ`) di `next build` tanpa `force-dynamic` redundan; verifikasi server mandiri di layout + page dipertahankan; `revalidatePath(..., "layout")`, `/onboarding`, dan `/dashboard` ditambahkan di [`actions.ts`](../src/features/households/actions.ts) & [`invitation-actions.ts`](../src/features/households/invitation-actions.ts) |
| **`AUD-2E-03`** | `LOW` | *Write-on-GET* defensive healing di `resolveAuthenticatedEntryDestination` ikut mengubah `updated_at` | **RESOLVED** | `resolveAuthenticatedEntryDestination()` di [`queries.ts`](../src/features/households/queries.ts) menjadi murni read-only; pembersihan write-side dipisah ke `healStaleActiveHouseholdPreference()` di [`service.ts`](../src/features/households/service.ts); HTTP probe live membuktikan `updated_at` identik sebelum/sesudah `GET /dashboard` |
| **`AUD-2E-04`** | `LOW` | `switchHouseholdAction` menyamakan semua error ke `household_access_denied` | **RESOLVED** | Dipisah menjadi 4 kode ter-sanitasi (`household_access_denied`, `household_switch_invalid_input`, `household_switch_failed`, `household_switch_unexpected`) melalui `mapOnboardingQueryErrorAlert()` di [`errors.ts`](../src/features/households/errors.ts), [`actions.ts`](../src/features/households/actions.ts), dan [`onboarding/page.tsx`](../src/app/(onboarding)/onboarding/page.tsx) |
| **`AUD-2E-05`** | `LOW` | Fallback `error.tsx` berisiko loop & isolasi state `CreateInvitationForm` / `RevokeInvitationButton` | **RESOLVED** | Kedua `error.tsx` diarahkan ke `/onboarding?mode=switch`; React `key` eksplisit dipasang pada `CreateInvitationForm` & `RevokeInvitationButton`; state-scoping helper `resolveScopedCreateInvitationState` & `resolveScopedRevokeInvitationState` + cleanup timeout copy ditambahkan |
| **`NV-2E-01`** | `NOT VERIFIED` | Pengujian konkuren `active_household_id` & race fallback `INSERT` `23505` | **CLOSED** | Unit barrier harness (`multi-household-context.test.ts`) + **2 proses OS independen** (`switch-household-worker.mjs`) & 2 client live pada `phase2e-multi-household-context.integration.test.ts` (Skenario 4) |
| **`NV-2E-02`** | `NOT VERIFIED` | Pembuktian tidak ada data household lama setelah switching | **CLOSED** *(level SSR/komponen/query/HTTP; keterbatasan browser E2E dicatat di Bagian 5)* | `tests/unit/household-ui-isolation.test.ts` (`4/4` lulus), Skenario 5 live integration (`phase2e`), dan 16 live production HTTP probes |
| **`NV-2E-03`** | `NOT VERIFIED` | Cakupan test otomatis untuk `getVerifiedHouseholdShellData` | **CLOSED** | Unit test langsung di `tests/unit/multi-household-context.test.ts` mencakup active member, foreign household, ex-member, guest, UUID invalid, mismatch `activeHouseholds`, dan sanitasi DB error |

---

## 2. Daftar File yang Diubah dan Ditambahkan

### Kode Aplikasi (12 file diubah)
- [`src/features/households/errors.ts`](../src/features/households/errors.ts)
- [`src/features/households/service.ts`](../src/features/households/service.ts)
- [`src/features/households/queries.ts`](../src/features/households/queries.ts)
- [`src/features/households/actions.ts`](../src/features/households/actions.ts)
- [`src/features/households/invitation-errors.ts`](../src/features/households/invitation-errors.ts)
- [`src/features/households/invitation-service.ts`](../src/features/households/invitation-service.ts)
- [`src/features/households/invitation-actions.ts`](../src/features/households/invitation-actions.ts)
- [`src/features/households/components/create-invitation-form.tsx`](../src/features/households/components/create-invitation-form.tsx)
- [`src/features/households/components/revoke-invitation-button.tsx`](../src/features/households/components/revoke-invitation-button.tsx)
- [`src/app/(onboarding)/onboarding/page.tsx`](../src/app/(onboarding)/onboarding/page.tsx)
- [`src/app/(dashboard)/h/[householdId]/error.tsx`](../src/app/(dashboard)/h/%5BhouseholdId%5D/error.tsx)
- [`src/app/(dashboard)/h/[householdId]/members/error.tsx`](../src/app/(dashboard)/h/%5BhouseholdId%5D/members/error.tsx)
- [`src/app/(dashboard)/h/[householdId]/members/page.tsx`](../src/app/(dashboard)/h/%5BhouseholdId%5D/members/page.tsx) *(13 file kode aplikasi total)*

### Konfigurasi Test & Test Suite (1 diubah, 2 baru, 1 diperluas)
- [`vitest.config.ts`](../vitest.config.ts) *(diubah: `oxc.jsx.runtime = "automatic"` agar Vite 8.4.6 dapat mengimpor `.tsx` Next.js tanpa mengubah `"jsx": "preserve"` pada `tsconfig.json`)*
- [`tests/unit/multi-household-context.test.ts`](../tests/unit/multi-household-context.test.ts) *(diperluas menjadi 14 test)*
- [`tests/unit/household-ui-isolation.test.ts`](../tests/unit/household-ui-isolation.test.ts) *(baru: 4 test)*
- [`tests/integration/helpers/switch-household-worker.mjs`](../tests/integration/helpers/switch-household-worker.mjs) *(baru: worker lintas-proses OS)*
- [`tests/integration/phase2e-multi-household-context.integration.test.ts`](../tests/integration/phase2e-multi-household-context.integration.test.ts) *(diperluas menjadi 5 skenario live Supabase)*

### Dokumentasi
- [`docs/PHASE2E_REMEDIATION_REPORT.md`](./PHASE2E_REMEDIATION_REPORT.md) *(file ini)*

*(Nol perubahan pada `supabase/migrations/00001..00010`, nol migration `00011`, nol perubahan `package.json` / `package-lock.json` / `tsconfig.json`.)*

---

## 3. Penjelasan Solusi Teknis (Task 1–6)

### Task 1 — `AUD-2E-01`: Race Condition Fallback `INSERT` & `23505` Recovery
- Helper `isProfileSensitiveDetailsUserPkConflict(error)` hanya mencocokkan `error.code === "23505"` apabila `message`/`details` memuat `profile_sensitive_details_pkey` atau `(user_id)`. Konflik `23505` pada constraint lain maupun error DB non-`23505` (mis. `57014`) **tidak** dipulihkan diam-diam dan dikembalikan sebagai `{ ok: false, reason: "database_error" }`.
- Saat fallback `INSERT` gagal karena `profile_sensitive_details_pkey`, `executeSwitchHouseholdForUser` melakukan recovery `UPDATE` yang **hanya** menyentuh kolom `active_household_id` (tidak memakai `.upsert()`, menjaga pencabutan hak `UPDATE (user_id)` pada migrasi `00008`).
- Bila recovery `UPDATE` mengembalikan `FORBIDDEN_ACTIVE_HOUSEHOLD` atau `42501` (mis. keanggotaan dicabut tepat di tengah request), hasil dikembalikan sebagai `reason: "access_denied"`.
- Error pada query membership awal (`SELECT`) dipisahkan: hanya `42501` atau ketiadaan membership aktif yang mengembalikan `access_denied` (dan membersihkan preferensi basi); error transien DB tidak menghapus preferensi valid pengguna dan dikembalikan sebagai `database_error`.

### Task 2 — `AUD-2E-02`: Rendering Dinamis, Duplikasi Query & Revalidation
- **Rendering `members/page.tsx`:** Hasil `next build` membuktikan rute `/h/[householdId]/members` **sudah otomatis dinamis (`ƒ`)** karena pemanggilan `cookies()` di `createServerSupabaseClient()` serta pewarisan dari `layout.tsx`. Oleh karena itu, `export const dynamic = "force-dynamic"` **tidak** ditambahkan secara redundan.
- **Evaluasi duplikasi `getUser()` / query:** Verifikasi mandiri di `getVerifiedHouseholdShellData` (layout) maupun `getVerifiedHouseholdContext` (page/members) **sengaja dipertahankan** demi batas keamanan server saat navigasi parsial RSC Next.js di mana `layout.tsx` tidak selalu dieksekusi ulang.
- **Cakupan `revalidatePath`:** `switchHouseholdAction` kini merevalidasi `buildHouseholdPath(result.householdId)` dengan cakupan `"layout"`, ditambah `/onboarding` dan `/dashboard`; `createHouseholdAction` dan `acceptInvitationAction` turut merevalidasi `/dashboard`, `/h` (`"layout"`), dan layout tujuan agar switcher & daftar household selalu mutakhir.

### Task 3 — `AUD-2E-03`: Penghapusan *Write-on-GET*
- Blok `UPDATE profile_sensitive_details` pada `resolveAuthenticatedEntryDestination()` telah dihapus. Route `GET /dashboard` sekarang **murni read-only**: preferensi `active_household_id` yang basi/asing/nonaktif diabaikan di memori melalui `resolvePreferredHouseholdId()` dan jatuh ke household aktif pertama atau `/onboarding`, tanpa menyentuh `updated_at` pada `profile_sensitive_details`.
- Logika pembersihan write-side dipisahkan ke helper `healStaleActiveHouseholdPreference(supabase, userId, staleHouseholdId, replacementHouseholdId)` di [`service.ts`](../src/features/households/service.ts) yang hanya dipanggil pada alur mutasi/penolakan switch yang relevan (`service.ts:173-179`).

### Task 4 — `AUD-2E-04`: Klasifikasi Error `switchHouseholdAction`
- `switchHouseholdAction` kini memisahkan secara tegas:
  1. Sesi tidak valid / guest -> `/login?next=%2Fonboarding&reason=session_expired`
  2. Input tidak valid (Zod `safeParse` gagal) -> `/onboarding?error=household_switch_invalid_input`
  3. Membership tidak valid / asing / nonaktif (`reason: "access_denied"`) -> `/onboarding?error=household_access_denied`
  4. Error DB/transien (`reason: "database_error"`) -> `/onboarding?error=household_switch_failed`
  5. Exception tak terduga (ditangkap `try/catch` yang **hanya** membungkus `executeSwitchHouseholdForUser`, bukan `redirect()`) -> `/onboarding?error=household_switch_unexpected`
- Seluruh pesan pengguna pada `mapOnboardingQueryErrorAlert()` disanitasi tanpa SQLSTATE, nama tabel, atau stack trace.

### Task 5 — `AUD-2E-05`: Error Fallback & State Isolation
- Tautan fallback pada `src/app/(dashboard)/h/[householdId]/error.tsx` (sebelumnya `/onboarding?mode=create`) dan `src/app/(dashboard)/h/[householdId]/members/error.tsx` (sebelumnya `/onboarding`, berisiko redirect loop ke `preferredHouseholdId` yang sedang gagal) keduanya diubah ke **`/onboarding?mode=switch`**.
- `CreateInvitationForm` diberi `key={context.household.id}` dan `RevokeInvitationButton` diberi `key={`${context.household.id}:${inv.id}`}` pada `members/page.tsx`.
- Sebagai *defense-in-depth* di luar React `key`, kedua komponen memfilter state `useActionState` lewat `resolveScopedCreateInvitationState(state, householdId)` dan `resolveScopedRevokeInvitationState(state, householdId, invitationId)` agar kredensial sekali-tampil (`revealedInvitation`) maupun status pencabutan tidak pernah bocor lintas-household. Timer salin clipboard pada `CreateInvitationForm` juga dibersihkan saat unmount/`householdId` berubah.

### Task 6 — Penutupan `NV-2E-01` s.d. `NV-2E-03`
- **`NV-2E-01`:** Ditutup dengan harness barrier paralel (`tests/unit/multi-household-context.test.ts`), **2 proses OS Node.js terpisah** (`tests/integration/helpers/switch-household-worker.mjs`) yang memicu `POST` (`INSERT`) paralel -> `23505` nyata dari PostgreSQL `profile_sensitive_details_pkey` -> recovery `PATCH` (`UPDATE`), serta pengujian `executeSwitchHouseholdForUser` live untuk kasus same household, different household, foreign household, dan error non-`23505` (`57014`).
- **`NV-2E-02`:** Ditutup dengan render test SSR `HouseholdLayout` + `HouseholdLandingPage` + `HouseholdMembersPage` sebelum & sesudah `switchHouseholdAction` (`tests/unit/household-ui-isolation.test.ts`), inspeksi React `key` tree, Skenario 5 live integration query/RLS/directory (`phase2e`), dan 16 live production HTTP probes.
- **`NV-2E-03`:** Ditutup dengan unit test langsung `getVerifiedHouseholdShellData` untuk active member, foreign household, ex-member (`inactive`), guest, UUID invalid (memastikan `0` query DB), ketidakcocokan `activeHouseholds`, dan sanitasi error DB.

---

## 4. Bukti Pengujian & Verifikasi

### 4.1 Gerbang Build & Quality

| Pemeriksaan | Hasil | Detail |
| --- | :---: | --- |
| `npm.cmd run typecheck` | **LULUS** | `tsc --noEmit` exit `0` |
| `npm.cmd test` (unit) | **LULUS** | **18 test files / 126 tests** (`7.54s`), termasuk `multi-household-context.test.ts` (**14/14**) & `household-ui-isolation.test.ts` (**4/4**) |
| `npm.cmd run test:integration` (live Supabase) | **LULUS** | **6 test files / 43 tests** (`90.09s`): Phase 1/1.1 (**17/17**), Phase 2A (**3/3**), Phase 2B (**4/4**), Phase 2C (**8/8**), Phase 2D (**6/6**), Phase 2E (**5/5**) |
| `npm.cmd run lint` | **LULUS** | `eslint .` exit `0` (`0` error, `0` warning) |
| `npm.cmd run build` | **LULUS** | `Next.js 15.5.31`; seluruh rute privat (`/dashboard`, `/onboarding`, `/join`, `/account/profile`, `/h/[householdId]`, `/h/[householdId]/members`) dinamis (`ƒ`); Middleware `121 kB` |
| Secret scan `.next/static` | **LULUS** | **`SECRET_SCAN_CLEAN`** |

### 4.2 Live Production HTTP Probes (`next start`, `127.0.0.1:3126`)

Total **16 / 16 probes lulus**:

| Skenario | Status | Lokasi / Verifikasi |
| --- | :---: | --- |
| Guest `GET /dashboard` | `307` | `/login?next=%2Fdashboard` |
| Guest `GET /h/[alpha]` | `307` | `/login?next=%2Fh%2F...` |
| Guest `GET /h/[alpha]/members` | `307` | `/login?next=%2Fh%2F...%2Fmembers` |
| **Ani `GET /dashboard` (no write-on-GET)** | **`307`** | `/h/[preferredId]` — **`updated_at` identik (`2026-12-27T08:49:27.137795+00:00`)** |
| Ani `GET /h/[alpha]` | `200` | `Admin Aktif`, alamat Alpha hadir, Beta & Gamma tidak ada |
| Ani `GET /h/[alpha]/members` | `200` | Form admin *"Buat Undangan Baru"* tampil |
| Ani `GET /h/[beta]` (saat `pref=Alpha`) | `200` | `Anggota Aktif`, alamat Beta hadir, Alpha & Gamma tidak ada |
| Ani `GET /h/[beta]/members` | `200` | Mode member (*"Pengelolaan undangan khusus Admin"*), form admin tidak tampil |
| Ani `GET /h/[gamma]` (foreign) | `307` | `/onboarding?error=household_access_denied` (`0` kebocoran data) |
| Dodi `GET /h/[alpha]` (ex-member) | `307` | `/onboarding?error=household_access_denied` (`0` kebocoran data) |
| Ani `GET /onboarding?mode=switch` | `200` | Menampilkan Alpha & Beta saja, tanpa Gamma |
| Ani `GET /onboarding?error=household_access_denied` | `200` | *"Akses kelompok tidak valid"* (tanpa detail SQL) |
| Ani `GET /onboarding?error=household_switch_invalid_input` | `200` | *"Permintaan perpindahan tidak valid"* (tanpa detail SQL) |
| Ani `GET /onboarding?error=household_switch_failed` | `200` | *"Gangguan layanan sementara"* (tanpa detail SQL) |
| Ani `GET /onboarding?error=household_switch_unexpected` | `200` | *"Kendala sistem tak terduga"* (tanpa detail SQL) |
| Ani `GET /account/profile` | `200` | Tetap global (`0` kebocoran alamat/data household) |

### 4.3 Integritas Migrasi & Katalog Keamanan PostgreSQL (Read-Only)
- `git diff --name-status 43ddc8a -- supabase/migrations` -> **kosong** (migrasi `00001`–`00008` tidak berubah); berkas `00009` dan `00010` cocok dengan `supabase_migrations.schema_migrations` (`00010_household_invitation_rpcs_and_guards` = `20261227040852`); tidak ada `00011`.
- **RLS aktif (`relrowsecurity = true`)** pada seluruh **12 tabel** (`11` tabel `public` + `private.household_creation_idempotency`).
- **`anon` table grants:** **`null`** (`0` grant pada `households`, `household_members`, `household_invitations`, `profile_sensitive_details`).
- **`profile_sensitive_details` column privileges (`authenticated`):** `UPDATE` tetap terbatas pada `(active_household_id, payment_info, payment_info_visibility, phone, phone_visibility)` — `user_id`, `created_at`, dan `updated_at` tetap terkunci.
- **Trigger:** `trg_psd_guard` (`trg_guard_profiles_and_privacy`) dan `trg_psd_updated_at` (`handle_updated_at`) aktif (`tgenabled = 'O'`).
- **Core policies:** seluruh 9 policy RLS inti tetap utuh.

---

## 5. Skenario yang Masih Belum Dapat Diverifikasi (Keterbatasan Infrastruktur)

1. **Browser Headless E2E (Playwright / JSDOM):** `package.json` tidak memasang `playwright` atau `jsdom`, dan sesuai batasan remedi tidak ada dependency baru yang dipasang. Oleh karena itu, interaksi DOM browser nyata saat *soft navigation* (mengisi input pada Kos Alpha, mengklik switcher, lalu menekan tombol Back/Forward browser) belum diuji di engine browser headless. Sebagai bukti alternatif yang kuat, isolasi pasca-switching telah diverifikasi melalui render SSR sebelum/sesudah switch + React `key` tree + scoped state helpers (`household-ui-isolation.test.ts`), Skenario 5 live Supabase (`phase2e`), dan 16 live production HTTP probes.
2. **Penghapusan Baris `profile_sensitive_details` pada Uji Live `23505`:** Role `authenticated` sengaja **tidak** memiliki privilege `DELETE` pada `profile_sensitive_details` (dan `service_role` tidak digunakan di test/app). Oleh sebab itu, pada pengujian live 2 proses OS (`switch-household-worker.mjs`), kondisi *"initial `PATCH` mengembalikan `0` baris"* disimulasikan via interceptor `fetch` client, lalu kedua proses OS benar-benar mengeksekusi **`POST` (`INSERT`) nyata** ke PostgreSQL (menerima `SQLSTATE 23505` asli dari `profile_sensitive_details_pkey`) dan **`PATCH` (`UPDATE`) recovery nyata** terhadap database staging `rmczgjbaeozflinrbgrk`.

---

## 6. Risiko Tersisa

1. **`auth_leaked_password_protection`:** Pengaturan Dashboard Supabase Auth (pre-existing, terdokumentasi di [`SECURITY_REVIEW.md`](./SECURITY_REVIEW.md)).
2. **Rate Limiting Terdistribusi:** Belum menggunakan store eksternal (Redis/Upstash); pada MVP mengandalkan entropi token dan guard database.
3. **Subpath Baru Modul Bisnis:** Pada fase berikutnya, setiap subpath household baru (`expenses`, `settlements`, `chores`, `reports`) wajib didaftarkan ke `ALLOWED_HOUSEHOLD_SUBPATHS` (`constants.ts`) dan `HouseholdNavLinks`.
4. **Data Uji Staging:** Baris sintetis uji tetap berada di staging `rmczgjbaeozflinrbgrk` karena `public.audit_logs` bersifat *immutable* dan tidak dimodifikasi/dihapus.

---

## 7. Git Diff Summary

Output `git diff --stat` terhadap baseline `43ddc8a` (file tracked yang diubah):

```text
 docs/DATABASE_SCHEMA.md                  |   9 +-
 docs/SECURITY_REVIEW.md                  |  18 ++-
 src/app/(dashboard)/account/layout.tsx   |   8 +-
 src/app/(onboarding)/onboarding/page.tsx | 259 +++++++++++++++++++++----------
 src/app/page.tsx                         |  10 +-
 src/lib/supabase/rpc.ts                  | 239 ++++++++++++++++++++++++++++
 src/types/database.types.ts              |  38 +++++
 tests/unit/supabase-rpc-mappers.test.ts  | 140 +++++++++++++++++
 vitest.config.ts                         |   5 +
 9 files changed, 635 insertions(+), 91 deletions(-)
```

File baru / untracked pada keseluruhan rangkaian Phase 2C–2E mencakup `src/features/households/*`, `src/app/(dashboard)/h/`, `src/app/dashboard/`, `src/app/join/`, `supabase/migrations/00009_*.sql`, `00010_*.sql`, `tests/integration/helpers/*`, test suites `phase2c..2e`, dan laporan `docs/PHASE2C..2E*.md`.

---

**Keputusan Akhir: `READY FOR FINAL REVIEW`** — Seluruh temuan wajib `AUD-2E-01`..`AUD-2E-05` dan `NV-2E-01`..`NV-2E-03` telah ditangani dan diverifikasi. Pengerjaan berhenti di sini menunggu persetujuan final sebelum memulai Phase 3.
