# KosMate — Phase 2E Completion Report (Multi-Household URL Context)

**Tanggal:** 27 Desember 2026  
**Proyek Supabase:** `kosmate` (`rmczgjbaeozflinrbgrk`) — PostgreSQL `17.12.0.012`, region `ap-southeast-1`  
**Status Gate:** **`READY FOR REVIEW`** *(Tahap akhir Phase 2 selesai; modul bisnis belum dimulai)*

---

## 1. Arsitektur Multi-Household (URL-First)

- Setiap halaman operasional berada di bawah konteks URL eksplisit **`/h/[householdId]/...`** (`layout.tsx`, `page.tsx`, `members/page.tsx`).
- Boundary verifikasi otorisasi & membership aktif kini berjalan langsung pada **`src/app/(dashboard)/h/[householdId]/layout.tsx`** (`export const dynamic = "force-dynamic"`), sehingga akses tidak sah ditolak **sebelum** Suspense/loading boundary mengirimkan payload apa pun — menghasilkan **HTTP `307` murni** ke `/onboarding?error=household_access_denied`.
- Halaman profil **`/account/profile`** tetap global dan **tidak membaca maupun menampilkan** `active_household_id` ataupun data household.
- Route masuk terautentikasi **`/dashboard`** menyelesaikan preferensi navigasi secara aman ke `/h/[preferredHouseholdId]` atau `/onboarding` bila belum memiliki kelompok aktif.
- Kolom `profile_sensitive_details.active_household_id` **hanya** menjadi preferensi redirect navigasi terakhir, **tidak pernah** dipakai sebagai sumber otorisasi.

---

## 2. Mekanisme Membership Discovery

- Helper terpusat `listUserActiveHouseholds(supabase, userId)` pada [`src/features/households/queries.ts`](../src/features/households/queries.ts):
  - Meminta `household_members` dengan filter `.eq("user_id", userId)` dan `.eq("status", "active")` yang di-join ke `households(id, name, timezone)` di bawah RLS.
  - Menyaring ulang `row.status === "active"` dan hasil join non-null (*defense-in-depth*) sehingga mantan penghuni (`inactive`) dan household asing tidak pernah muncul.
  - Mengembalikan `role` sesuai data PostgreSQL per household (pengguna yang sama dapat menjadi `admin` di Kos Alpha dan `member` di Kos Beta).
- Daftar keanggotaan aktif ditampilkan di:
  - [`HouseholdSwitcher`](../src/features/households/components/household-switcher.tsx) (desktop sidebar & mobile top bar).
  - Halaman [`/onboarding?mode=switch`](../src/app/(onboarding)/onboarding/page.tsx) (*"Kelompok Kos Aktif Anda"*).

---

## 3. Household Switching (Desktop & Mobile)

- Server Action **`switchHouseholdAction`** ([`src/features/households/actions.ts`](../src/features/households/actions.ts)) memvalidasi UUID tujuan & subpath aman (`sanitizeHouseholdSubpath`: hanya `""` atau `"/members"`).
- Service **`executeSwitchHouseholdForUser`** ([`src/features/households/service.ts`](../src/features/households/service.ts)):
  1. Memverifikasi baris `household_members` (`status = 'active'`) dan `households` untuk `targetHouseholdId` di bawah RLS.
  2. Bila gagal/tidak aktif/asing, menghapus preferensi basi (`active_household_id = null` bila menunjuk target tersebut) dan mengalihkan ke `/onboarding?error=household_access_denied`.
  3. Bila valid, menyinkronkan `active_household_id` melalui **`UPDATE (active_household_id)`** *(dengan fallback `INSERT` jika baris belum ada)* — **tidak** memakai `UPSERT` agar mematuhi pencabutan hak `UPDATE (user_id)` pada migrasi `00008`.
  4. Merevalidasi path tujuan dan `redirect()` ke `/h/[targetHouseholdId]` atau `/h/[targetHouseholdId]/members`.
- Navigasi mobile terdiri dari header switcher ringkas (`compact`) dan bottom navigation bar (`Ringkasan`, `Anggota`, `Kelompok`, `Profil`). Navigasi desktop menggunakan sidebar persisten `256px` lengkap dengan switcher, menu, dan kartu akun global.

---

## 4. Active Household Preference

- `resolvePreferredHouseholdId(activeHouseholds, savedPreference)` hanya memakai `savedPreference` apabila benar-benar ada di dalam `activeHouseholds`. Bila tidak valid/basi, jatuh ke household aktif pertama atau `null`.
- `resolveAuthenticatedEntryDestination()` (dipakai `/dashboard`) melakukan *defensive healing* pada `active_household_id` yang basi sebelum mengarahkan pengguna.
- Di sisi database, trigger `private.trg_guard_profiles_and_privacy()` (`00008`) menolak pembaruan `active_household_id` ke household asing atau nonaktif (`FORBIDDEN_ACTIVE_HOUSEHOLD`), dan `deactivate_or_leave_member` (`00005`) otomatis mereset `active_household_id = NULL` saat anggota keluar/dinonaktifkan.

---

## 5. URL Context Security

- **Guest:** `middleware.ts` mengalihkan akses `/dashboard`, `/onboarding`, `/join`, `/account`, dan `/h/*` ke `/login?next=...` (`307`).
- **Session Expired:** Verifikasi selalu memakai `supabase.auth.getUser()` (bukan `getSession()`).
- **UUID Invalid / Household Asing / Ex-Member:** Ditolak langsung di `getVerifiedHouseholdShellData` pada `layout.tsx` -> HTTP `307` ke `/onboarding?error=household_access_denied` tanpa kebocoran nama, alamat, role, ataupun data lain.
- **Role Isolation Antar Household:** Perubahan `active_household_id` ke Kos Beta (`member`) di Tab 2 tidak menurunkan hak `admin` pada Kos Alpha di Tab 1 dan tidak menaikkan hak `member` pada Kos Beta menjadi `admin`.

---

## 6. Cache & Client State Isolation

- Seluruh rute multi-household (`/dashboard`, `/h/[householdId]/layout.tsx`, `/h/[householdId]/page.tsx`, `/join/page.tsx`, `/onboarding/page.tsx`) menetapkan **`export const dynamic = "force-dynamic"`**.
- Pada `src/app/(dashboard)/h/[householdId]/layout.tsx`, `<HouseholdSwitcher>`, `<HouseholdNavLinks>`, dan **`<main key={currentHousehold.id}>`** diberi `key` berdasarkan `householdId` aktif, sehingga React otomatis me-reset seluruh state client ketika pengguna berpindah household (*soft navigation*).
- `getVerifiedHouseholdContext` sengaja **tidak** dibungkus `React.cache()` global antar-request; seluruh query berjalan ter-scope `household_id` di bawah RLS JWT user.

---

## 7. Perubahan Database

- **Tidak ada migration baru** (`00011` tidak dibuat).
- Seluruh migrasi **`00001`–`00010`** tetap utuh dan terkonfirmasi melalui `list_migrations` (terakhir `00010_household_invitation_rpcs_and_guards` = `20261227040852`).
- **Supabase Advisors:**
  - Security: `INFO` `rls_enabled_no_policy` pada `private.household_creation_idempotency` (default-deny yang disengaja), `WARN` `17` RPC `SECURITY DEFINER` yang disengaja untuk `authenticated`, dan `WARN` pre-existing `auth_leaked_password_protection`.
  - Performance: tidak ada temuan baru (`10` `INFO` `unused_index` lama).
- **Perbaikan Aplikasi Penting Selama Pengujian Live:** `executeSwitchHouseholdForUser` awalnya memakai `.upsert({ user_id, active_household_id })` yang ditolak `42501` oleh PostgreSQL karena migrasi `00008` sengaja mencabut hak `UPDATE (user_id)` pada `profile_sensitive_details`. Diperbaiki menjadi `UPDATE (active_household_id)` dengan fallback `INSERT` bila baris belum ada — menjaga `GRANT` database tetap *least-privilege*.

---

## 8. Bukti Pengujian & Regresi

| Pemeriksaan | Hasil |
| --- | --- |
| `npm.cmd run typecheck` | **Lulus** (Exit `0`) |
| `npm.cmd test` (unit) | **Lulus** — **17 file / 113 test** (termasuk 5 test baru [`multi-household-context.test.ts`](../tests/unit/multi-household-context.test.ts)) |
| `npm.cmd run test:integration` (live Supabase) | **Lulus** — **6 file / 41 test** (`71.50s`): Phase 1/1.1 (**17/17**), Phase 2A (**3/3**), Phase 2B (**4/4**), Phase 2C (**8/8**), Phase 2D (**6/6**), **Phase 2E ([`phase2e-multi-household-context.integration.test.ts`](../tests/integration/phase2e-multi-household-context.integration.test.ts), 3/3)** |
| `npm.cmd run lint` | **Lulus** (Exit `0`, 0 error, 0 warning) |
| `npm.cmd run build` | **Lulus** (`Next.js 15.5.31`, `/dashboard` `147 B`, `/h/[householdId]` `167 B`, `/h/[householdId]/members` `5.17 kB`, `/onboarding` `3.79 kB`, Middleware `121 kB`) |
| Secret scan `.next/static` | **`SECRET_SCAN_CLEAN`** |

*(Catatan perbaikan minor tes regresi: assertion pada `phase2c` skenario 5 diperbarui dari `.eq("name", name)` ke `.ilike("name", name)` agar tahan terhadap variasi huruf besar/kecil pemenang race condition dua proses OS.)*

---

## 9. Hasil HTTP Probes Live (`next start`, `127.0.0.1:3125`)

| Rute / Skenario | Status | Lokasi / Hasil Verifikasi |
| --- | :---: | --- |
| Guest `GET /dashboard` | **`307`** | `/login?next=%2Fdashboard` |
| Guest `GET /h/[alpha]` | **`307`** | `/login?next=%2Fh%2F...` |
| Auth `Ani` `GET /dashboard` | **`307`** | `/h/[preferredId]` |
| Auth `Ani` `GET /h/[alpha]` | **`200`** | `Kos Alpha` + `Admin Aktif` + switcher memuat `Alpha` & `Beta` (tanpa `Gamma` & tanpa alamat `Beta`) |
| Auth `Ani` `GET /h/[beta]` | **`200`** | `Kos Beta` + `Anggota Aktif` + switcher memuat `Alpha` & `Beta` (tanpa alamat `Alpha` & tanpa `Gamma`) |
| Auth `Ani` `GET /h/[beta]/members` | **`200`** | Mode anggota (`Anggota Aktif`, *"Pengelolaan undangan khusus Admin"*) |
| Auth `Ani` `GET /h/[gamma]` (foreign) | **`307`** | `/onboarding?error=household_access_denied` (nol kebocoran data `Gamma`) |
| Auth `Dodi` `GET /h/[alpha]` (ex-member) | **`307`** | `/onboarding?error=household_access_denied` (nol kebocoran data `Alpha`) |
| Auth `Ani` `GET /onboarding?mode=switch` | **`200`** | Menampilkan *"Kelompok Kos Aktif Anda"* (`Alpha` & `Beta`, tanpa `Gamma`) |
| Auth `Ani` `GET /account/profile` | **`200`** | Tetap global (nol kebocoran nama/alamat household) |

*(Seluruh preferensi `active_household_id` akun uji dipulihkan di `finally`/`afterAll`; `public.audit_logs` bersifat immutable dan tidak dimodifikasi/dihapus.)*

---

## 10. File yang Berubah & Risiko Residual

**File Utama yang Ditambah / Diubah pada Phase 2E:**
- [`src/features/households/constants.ts`](../src/features/households/constants.ts)
- [`src/features/households/schemas.ts`](../src/features/households/schemas.ts)
- [`src/features/households/queries.ts`](../src/features/households/queries.ts)
- [`src/features/households/service.ts`](../src/features/households/service.ts)
- [`src/features/households/actions.ts`](../src/features/households/actions.ts)
- [`src/features/households/components/household-switcher.tsx`](../src/features/households/components/household-switcher.tsx) *(baru)*
- [`src/features/households/components/household-nav-links.tsx`](../src/features/households/components/household-nav-links.tsx) *(baru)*
- [`src/app/(dashboard)/h/[householdId]/layout.tsx`](../src/app/(dashboard)/h/%5BhouseholdId%5D/layout.tsx)
- [`src/app/(dashboard)/h/[householdId]/page.tsx`](../src/app/(dashboard)/h/%5BhouseholdId%5D/page.tsx)
- [`src/app/dashboard/page.tsx`](../src/app/dashboard/page.tsx) *(baru)*
- [`src/app/(onboarding)/onboarding/page.tsx`](../src/app/(onboarding)/onboarding/page.tsx)
- [`src/app/(dashboard)/account/layout.tsx`](../src/app/(dashboard)/account/layout.tsx)
- [`src/app/join/page.tsx`](../src/app/join/page.tsx)
- [`src/app/page.tsx`](../src/app/page.tsx)
- [`tests/unit/multi-household-context.test.ts`](../tests/unit/multi-household-context.test.ts) *(baru)*
- [`tests/integration/phase2e-multi-household-context.integration.test.ts`](../tests/integration/phase2e-multi-household-context.integration.test.ts) *(baru)*
- [`tests/integration/phase2c-household-onboarding.integration.test.ts`](../tests/integration/phase2c-household-onboarding.integration.test.ts) *(perbaikan `.ilike`)*

**Risiko Residual:**
1. **`auth_leaked_password_protection`:** Pengaturan Dashboard Supabase Auth (sebelumnya sudah didokumentasikan pada [`SECURITY_REVIEW.md`](./SECURITY_REVIEW.md)).
2. **Rate Limiting Terdistribusi:** Tetap mengandalkan entropi token/kode dan batas DB pada MVP tanpa Redis/Upstash eksternal.
3. **Subpath Switcher Baru:** Saat modul bisnis ditambahkan pada fase berikutnya (`expenses`, `settlements`, `chores`, `reports`), subpath yang diizinkan perlu didaftarkan eksplisit pada `ALLOWED_HOUSEHOLD_SUBPATHS` di `constants.ts` dan `HouseholdNavLinks`.
4. **Data Uji Staging:** Data sintetis uji tetap berada di staging `rmczgjbaeozflinrbgrk` karena `public.audit_logs` bersifat *immutable*.

---

**Keputusan Akhir: `READY FOR REVIEW`** — Seluruh rangkaian **Phase 2 (2A–2E)** telah selesai. Pengerjaan berhenti di sini sebelum modul bisnis dimulai.
