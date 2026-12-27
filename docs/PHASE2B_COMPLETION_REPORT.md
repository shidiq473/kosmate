# KosMate — Phase 2B Completion Report (Profile & Privacy Settings)

**Tanggal:** 26 Desember 2026  
**Proyek Supabase:** `kosmate` (`rmczgjbaeozflinrbgrk`) — PostgreSQL `17.12.0.012`, region `ap-southeast-1`  
**Cakupan:** Halaman `/account/profile` (Identitas Profil & Pengaturan Privasi), migrasi maju `00008_phase2b_profile_system_column_guards.sql`, unit tests, dan integration tests terhadap Supabase live.  
**Status Gate:** **`READY FOR REVIEW`** *(Phase 2C, 2D, dan 2E belum dimulai)*

---

## 1. Alasan, Dampak Keamanan & Kompatibilitas Migrasi `00008`

Saat audit katalog PostgreSQL sebelum implementasi Phase 2B pada proyek `rmczgjbaeozflinrbgrk`, ditemukan celah privilege tingkat kolom pada `public.profiles` dan `public.profile_sensitive_details`:

- Sebelumnya `authenticated` memiliki hak `UPDATE` tingkat tabel penuh (`relacl: authenticated=rw/postgres` pada `profiles` dan `authenticated=arw/postgres` pada `profile_sensitive_details`), sehingga pemanggil PostgREST sah secara teknis masih dapat menimpa kolom `created_at` (dan tidak ada guard terhadap perubahan `id`/`user_id` di tingkat trigger).
- `profiles_full_name_check` hanya memeriksa `>= 2` karakter tanpa batas atas `<= 100`.
- `active_household_id` pada `profile_sensitive_details` belum memvalidasi apakah pengguna benar-benar anggota aktif di household yang dituju.

**Solusi (`00008_phase2b_profile_system_column_guards.sql`, versi `20261226164705`):**
1. **Non-destructive & tidak mengubah migrasi `00001`–`00007`.**
2. **Column-level GRANT:**
   - `public.profiles`: `authenticated` hanya memiliki `SELECT` dan `UPDATE (full_name)`.
   - `public.profile_sensitive_details`: `authenticated` hanya memiliki `SELECT`, `INSERT (user_id, phone, payment_info, active_household_id, phone_visibility, payment_info_visibility)`, dan `UPDATE (phone, payment_info, active_household_id, phone_visibility, payment_info_visibility)`.
   - Seluruh upaya `UPDATE` ke `id`, `user_id`, `created_at`, dan `updated_at` langsung ditolak oleh PostgreSQL dengan SQLSTATE `42501`.
3. **Constraint & Trigger Guard:**
   - `profiles_full_name_check`: `BETWEEN 2 AND 100` karakter.
   - `private.handle_new_user()` memangkas nama awal maksimal `100` karakter saat signup.
   - `private.trg_guard_profiles_and_privacy()` (`SECURITY INVOKER`, `SET search_path = ''`, dicabut dari `PUBLIC, anon, authenticated`) memvalidasi panjang `full_name`, format nomor telepon (`8..24` karakter, min `8` digit angka), panjang `payment_info` (`<= 200`), immutability kolom sistem, serta keanggotaan aktif pada `active_household_id`.
4. **Dampak Kompatibilitas:**
   - Seluruh RPC `SECURITY DEFINER` eksisting tetap berjalan normal (terbukti **17/17** regresi Phase 1/1.1 lulus).
   - Server Action `updateProfilePrivacyAction` menggunakan pola `UPDATE ...` dengan fallback `INSERT` (bukan `upsert`) sehingga hak `UPDATE (user_id)` tetap dicabut.

---

## 2. Ringkasan File yang Dibuat & Diubah

**Database & Dokumentasi**
- Baru: [`supabase/migrations/00008_phase2b_profile_system_column_guards.sql`](../supabase/migrations/00008_phase2b_profile_system_column_guards.sql)
- Diubah: [`docs/DATABASE_SCHEMA.md`](./DATABASE_SCHEMA.md)
- Diubah: [`docs/SECURITY_REVIEW.md`](./SECURITY_REVIEW.md)
- Baru: `docs/PHASE2B_COMPLETION_REPORT.md` (dokumen ini)

**Modul Profile & Privacy (`src/features/profile/`)**
- Baru: [`src/features/profile/constants.ts`](../src/features/profile/constants.ts) — Nilai enum & deskripsi Bahasa Indonesia yang persis mengikuti `contact_visibility_type` (`private`, `household_active`) dan `payment_visibility_type` (`household_active`, `counterparties_only`, `private`).
- Baru: [`src/features/profile/schemas.ts`](../src/features/profile/schemas.ts) — Validasi Zod 4 untuk identitas dan pengaturan privasi.
- Baru: [`src/features/profile/errors.ts`](../src/features/profile/errors.ts) — `ProfileLoadError` & `mapProfileDbError` yang membersihkan seluruh pesan internal SQL/PostgREST/nama tabel.
- Baru: [`src/features/profile/queries.ts`](../src/features/profile/queries.ts) — `getProfilePageData()` berbasis `supabase.auth.getUser()`, membaca hanya profil & privasi milik `user.id` tanpa `active_household_id` maupun data household.
- Baru: [`src/features/profile/actions.ts`](../src/features/profile/actions.ts) — `updateProfileIdentityAction` dan `updateProfilePrivacyAction`.
- Baru: [`src/features/profile/components/profile-identity-form.tsx`](../src/features/profile/components/profile-identity-form.tsx) & [`src/features/profile/components/profile-privacy-form.tsx`](../src/features/profile/components/profile-privacy-form.tsx).

**App Router & Navigasi**
- Baru: [`src/app/(dashboard)/account/layout.tsx`](../src/app/(dashboard)/account/layout.tsx)
- Baru: [`src/app/(dashboard)/account/profile/page.tsx`](../src/app/(dashboard)/account/profile/page.tsx)
- Baru: [`src/app/(dashboard)/account/profile/loading.tsx`](../src/app/(dashboard)/account/profile/loading.tsx)
- Baru: [`src/app/(dashboard)/account/profile/error.tsx`](../src/app/(dashboard)/account/profile/error.tsx)
- Diubah: [`src/app/(onboarding)/onboarding/page.tsx`](../src/app/(onboarding)/onboarding/page.tsx) & [`src/app/page.tsx`](../src/app/page.tsx) — Menambahkan tautan navigasi ke `/account/profile`.

**Pengujian**
- Baru: [`tests/unit/profile-schemas-and-errors.test.ts`](../tests/unit/profile-schemas-and-errors.test.ts)
- Baru: [`tests/unit/profile-queries-and-actions.test.ts`](../tests/unit/profile-queries-and-actions.test.ts)
- Baru: [`tests/integration/phase2b-profile-privacy.integration.test.ts`](../tests/integration/phase2b-profile-privacy.integration.test.ts)

---

## 3. Alur Pembacaan, Perubahan Profil & Privacy Settings

1. **Perlindungan Rute**: Middleware memeriksa sesi `/account/profile` menggunakan `supabase.auth.getUser()`. Pengguna anonim dialihkan ke `/login?next=%2Faccount%2Fprofile`; cookie sesi basi dialihkan dengan `&reason=session_expired` dan dihapus.
2. **Pembacaan Server (`getProfilePageData`)**: Memanggil ulang `getUser()` di server (tidak memakai `getSession()` maupun `user_metadata`), kemudian menjalankan query paralel RLS *self-only* ke `public.profiles` (`id, full_name, created_at, updated_at`) dan `public.profile_sensitive_details` (`user_id, phone, payment_info, phone_visibility, payment_info_visibility, updated_at`). Kolom `active_household_id` sengaja tidak dikirim ke UI profil global.
3. **Perubahan Identitas (`updateProfileIdentityAction`)**: Memvalidasi `fullName` (`2..100` karakter) via Zod 4, mengabaikan field sistem atau `user_id` kiriman browser, dan melakukan `UPDATE` khusus kolom `full_name` dengan filter `.eq("id", user.id)`.
4. **Perubahan Kontak & Privasi (`updateProfilePrivacyAction`)**:
   - Menggunakan kolom & enum aktual `profile_sensitive_details` (tidak ada pengaturan fiktif).
   - Memperbarui melalui `UPDATE` dengan fallback `INSERT` (jika baris belum ada) khusus `user_id = user.id`.
   - Tidak ada operasi langsung oleh browser ke tabel sensitif; seluruh pembacaan oleh rekan kos lain tetap melalui RPC `public.get_household_member_directory` yang memasking `phone` dan `payment_info` menjadi `NULL` di PostgreSQL.
5. **Avatar**: Tetap menggunakan komponen `AvatarInitials` (upload avatar ditunda dari MVP).

---

## 4. Hasil Pengujian & Verifikasi

| Pemeriksaan | Hasil |
| --- | --- |
| `npm.cmd run typecheck` | Lulus (Exit `0`) |
| `npm.cmd test` (unit) | Lulus — **12 file / 82 test** (termasuk 10 test unit baru Phase 2B) |
| `npm.cmd run test:integration` (live Supabase `rmczgjbaeozflinrbgrk`) | Lulus — **3 file / 24 test** (17 regresi Phase 1/1.1 + 3 Phase 2A + 4 Phase 2B) |
| `npm.cmd run lint` | Lulus (Exit `0`, 0 error, 0 warning) |
| `npm.cmd run build` | Lulus (Next.js `15.5.31`, `/account/profile` `5.86 kB`, Middleware `121 kB`) |
| Pemindaian secret `.next/static` | `SECRET_SCAN_CLEAN` (diperiksa pasca-build) |
| HTTP Probe `/account/profile` (guest / anonymous) | `307` -> `/login?next=%2Faccount%2Fprofile` |
| HTTP Probe `/account/profile` (stale / expired cookie) | `307` -> `/login?next=%2Faccount%2Fprofile&reason=session_expired` (`Cache-Control: private, no-cache, no-store, must-revalidate, max-age=0`) |
| HTTP Probe `/account/profile` (authenticated SSR cookie) | `200 OK` — merender `Profil & Privasi`, `Identitas Akun`, `Kontak & Pengaturan Privasi`, email user (`sec-admin-kos1@kosmate.test`), badge `Email Terverifikasi`; tanpa kebocoran `service_role` maupun `active_household_id` |
| Supabase `get_advisors` (`security`) | Tidak ada temuan baru (14 catatan intentional `SECURITY DEFINER` RPC + 1 warning dashboard `auth_leaked_password_protection`) |

> **Catatan Audit Workspace:** Direktori kerja `d:\kumpulan portofolio\kosmate` tidak memiliki repository `.git`, sehingga verifikasi riwayat perubahan dilakukan menggunakan timestamp filesystem terhadap `.next/BUILD_ID`, log eksekusi (`task-824`, `task-825`, `task-837`, `task-874`), serta katalog PostgreSQL & `supabase_migrations.schema_migrations` live. Tidak ada perubahan kode `src/`, `tests/`, maupun migrasi `supabase/` yang dilakukan saat sesi *resume* karena seluruh implementasi dan build sudah konsisten.

---

## 5. Risiko Keamanan yang Masih Tersisa

1. **Leaked Password Protection di Dashboard Auth**: Advisor keamanan Supabase masih mencatat `auth_leaked_password_protection` berstatus nonaktif (fitur tingkat proyek di Dashboard Supabase Auth / HaveIBeenPwned; disarankan diaktifkan sebelum rilis produksi).
2. **Perubahan Email Akun Belum Tersedia di MVP**: Email akun bersifat *read-only* di `/account/profile` agar tidak membuka risiko account takeover tanpa alur re-verifikasi dua alamat email.
3. **Risiko Sisi Klien / Perangkat Bersama**: Pengguna yang meninggalkan perangkat dalam keadaan login tetap dapat mengubah nama tampilan dan privasinya sendiri sampai menekan **Keluar**.
4. **Visibilitas Default `payment_info`**: Mengikuti spesifikasi v1.2, default `payment_info_visibility` adalah `'household_active'` (hanya terlihat oleh anggota aktif satu kos, bukan publik atau mantan anggota), dan pengguna dapat langsung menurunkannya ke `'counterparties_only'` atau `'private'` dari `/account/profile`.
5. **Risiko Residual Arsitektur Umum**: Tetap mengacu pada [`docs/SECURITY_REVIEW.md`](./SECURITY_REVIEW.md) bagian 9.
