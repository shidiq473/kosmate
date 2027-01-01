# KosMate — Phase 2D Completion Report (Invitation Flow)

**Tanggal:** 27 Desember 2026  
**Proyek Supabase:** `kosmate` (`rmczgjbaeozflinrbgrk`) — PostgreSQL `17.12.0.012`, region `ap-southeast-1`  
**Status Gate:** **`READY FOR REVIEW`** *(Phase 2E, household switching lengkap, dan modul bisnis belum dimulai)*

---

## 1. Fitur yang Diimplementasikan

- **Pembuatan Undangan (Admin-Only):** Form di `/h/[householdId]/members` yang memanggil `createHouseholdInvitationAction` -> `executeCreateInvitationForAdmin` -> RPC `public.create_household_invitation`. Menghasilkan token CSPRNG 256-bit & kode `KM-XXXX-XXXX-XXXX` 60-bit, menyimpan hanya hash SHA-256 dan `code_hint` termask (`KM-XX••-••••-••XX`), serta menampilkan plaintext **sekali** dengan tombol **Salin Kode** dan **Salin Tautan**.
- **Pengelolaan & Pencabutan Undangan (Admin-Only):** Daftar riwayat undangan di `/h/[householdId]/members` menampilkan `code_hint`, peran, target email opsional, tanggal dibuat/berakhir, status efektif (`Menunggu`, `Sudah Digunakan`, `Dicabut`, `Kedaluwarsa`), dan aksi **Cabut** melalui RPC `public.revoke_household_invitation`.
- **Pratinjau & Penerimaan Undangan (`/join`):** Halaman `/join` (dengan metadata `referrer: "no-referrer"`) mendukung tautan `/join?token=...` maupun input kode manual (`GET /join?code=...`). Token/kode di-hash SHA-256 di server lalu diperiksa lewat RPC `preview_household_invitation` sebelum pengguna menekan **Terima & Gabung Kelompok Kos** (`acceptInvitationAction` -> `accept_household_invitation`).
- **Integrasi Onboarding & Ringkasan Kos:** Kartu *"Gabung via Undangan"* pada `/onboarding` kini aktif mengarah ke `/join`, dan `/h/[householdId]` menampilkan alert sukses `?joined=1` serta tautan cepat ke `/h/[householdId]/members`.

---

## 2. Arsitektur Invitation Flow

1. **Middleware & Auth Preservation:** `/join` dan `/h` sudah berada di `PROTECTED_PATH_PREFIXES`, sehingga tamu anonim otomatis dialihkan `307` ke `/login?next=%2Fjoin%3Ftoken%3D...` dan kembali ke tautan semula setelah login/register.
2. **Pemisahan Modul Server vs Client:**
   - [`src/features/households/invitation-crypto.ts`](../src/features/households/invitation-crypto.ts) (server-only, `node:crypto`): CSPRNG token/kode, masking `code_hint`, normalisasi input kode, dan SHA-256 hashing.
   - [`src/features/households/invitation-schemas.ts`](../src/features/households/invitation-schemas.ts) (browser-safe Zod 4): validasi form pembuatan, pencabutan, format token/kode, dan penerimaan.
   - [`src/features/households/invitation-errors.ts`](../src/features/households/invitation-errors.ts): `deriveEffectiveInvitationStatus` dan `mapInvitationDbError` (menyaring SQLSTATE, hash, dan token mentah).
   - [`src/features/households/invitation-service.ts`](../src/features/households/invitation-service.ts) (server-only non-`"use server"`): orkestrasi crypto + RPC.
   - [`src/features/households/invitation-queries.ts`](../src/features/households/invitation-queries.ts): query RSC dengan verifikasi `supabase.auth.getUser()` server-side (`household_invitations` hanya dibaca bila `role === "admin"`, tanpa kolom `token_hash`/`code_hash`).
   - [`src/features/households/invitation-actions.ts`](../src/features/households/invitation-actions.ts) (`"use server"`): `createHouseholdInvitationAction`, `revokeHouseholdInvitationAction`, dan `acceptInvitationAction` (mengabaikan parameter identitas/household/role dari browser).

---

## 3. Perubahan Database & Status Migration

- **Migrasi `00001`–`00009`:** Tetap utuh dan **tidak dimodifikasi**.
- **Migrasi Maju Baru:** [`supabase/migrations/00010_household_invitation_rpcs_and_guards.sql`](../supabase/migrations/00010_household_invitation_rpcs_and_guards.sql) (version `20261227040852`, **tanpa tabel atau kolom baru**, non-destruktif):
  1. Memperketat `private.trg_guard_household_invitations()` (`INSERT`: normalisasi/validasi `invited_email`, strict single-use `max_uses = 1`, batas masa berlaku maks. 30 hari; `UPDATE`: mempertahankan seluruh immutability & transisi terminal `00007`).
  2. Menambahkan `public.create_household_invitation` (`SECURITY DEFINER`, `SET search_path = ''`, admin-only, expiry via `pg_catalog.now()`, tolak email anggota aktif `INVITEE_ALREADY_ACTIVE_MEMBER`).
  3. Menambahkan `public.revoke_household_invitation` (`SECURITY DEFINER`, `SET search_path = ''`, admin-only, `FOR UPDATE` row lock).
  4. Menambahkan `public.preview_household_invitation` (`STABLE SECURITY DEFINER`, `SET search_path = ''`, *privacy-strict*).
  5. Meningkatkan `public.accept_household_invitation` (memisahkan error terminal `INVITATION_REVOKED` dan `INVITATION_ALREADY_USED` sambil mempertahankan substring `INVITATION_NOT_ACTIVE` untuk kompatibilitas `AUD-TEST-05`, strict single-use `use_count = 1`, `status = 'accepted'`).
- **Dampak Data Historis:** `public.household_invitations` tetap memiliki **`109`** baris awal (0 baris multi-use); seluruh hak `INSERT`/`UPDATE` RLS admin dipertahankan agar pengujian regresi Phase 1 (`inviteAndJoin`, `AUD-TEST-05`) tetap lulus.

---

## 4. Token Security

- **Entropi:** Token link = `32` byte CSPRNG (`256` bit, `43` char URL-safe `base64url`). Kode manual = `12` karakter alfabet 32-simbol tanpa bias (`60` bit entropy, `KM-XXXX-XXXX-XXXX`).
- **Penyimpanan:** Hanya SHA-256 hex lowercase (`code_hash`, `token_hash`) dan `code_hint` bermasker (`KM-XX••-••••-••XX`). Plaintext tidak pernah tersimpan di tabel, `audit_logs`, server log, maupun pesan error.
- **Referrer Protection:** `/join` menetapkan metadata `<meta name="referrer" content="no-referrer" />` agar token di query string tidak bocor ke pihak ketiga.
- **Anti-Leak Preview:** `preview_household_invitation` mengembalikan seluruh metadata household/inviter sebagai `NULL` untuk status `not_found`, `revoked`, `already_used`, `expired`, dan `email_mismatch`; bahkan pada status `valid`, `household_id` internal tetap `NULL` sebelum acceptance.

---

## 5. Authorization, RLS & Supabase Advisors

- **Katalog Live (`rmczgjbaeozflinrbgrk`):**
  - Seluruh 4 RPC undangan: `prosecdef = true`, `anon_exec = false`, `auth_exec = true`.
  - `private.trg_guard_household_invitations`: `anon_guard_exec = false`, `auth_guard_exec = false`.
- **Security Advisor:**
  - `rls_enabled_no_policy` (`INFO`): `private.household_creation_idempotency` (default-deny yang disengaja).
  - `authenticated_security_definer_function_executable` (`WARN`): `17` RPC `SECURITY DEFINER` yang memang dirancang untuk dipanggil `authenticated` (`14` sebelumnya + `3` RPC undangan baru).
  - `auth_leaked_password_protection` (`WARN`): pengaturan Dashboard Supabase Auth yang sudah ada sebelumnya.
- **Performance Advisor:** Tidak ada temuan baru akibat migrasi `00010` (`idx_households_created_by_created_at` dari `00009` bahkan sudah terpakai dan keluar dari daftar `unused_index`).

---

## 6. Bukti Integration Testing (Live Supabase)

Perintah: `npm.cmd run test:integration` — **5 file / 38 test LULUS** (`57.62s`):
- **Phase 2D ([`phase2d-invitation-flow.integration.test.ts`](../tests/integration/phase2d-invitation-flow.integration.test.ts)) — 6/6 LULUS:**
  1. Guest (`anon`) ditolak `42501` pada tabel & seluruh 4 RPC undangan (`570ms`).
  2. Regular `member` (`Budi`) & admin kos lain (`Eka`) ditolak membuat, membaca (`0` baris), atau mencabut undangan Kos 1; email anggota aktif ditolak `INVITEE_ALREADY_ACTIVE_MEMBER`; admin `Ani` sukses mencabut dan token dicabut ditolak `INVITATION_REVOKED` (`1397ms`).
  3. Trigger DB menolak `max_uses = 2` (`SINGLE_USE_INVITATION_REQUIRED`) & expiry `+45d` (`INVITATION_EXPIRY_OUT_OF_RANGE`); tidak ada plaintext token/code pada `household_invitations` maupun `audit_logs` (`526ms`).
  4. `preview_household_invitation` menjaga privasi pada `not_found`, `email_mismatch` (nol metadata bocor), `valid` (`household_id: null`), dan `already_member` (`700ms`).
  5. Konkurensi 2 proses OS #1 (`3558ms` — lihat Bagian 7).
  6. Konkurensi 2 proses OS #2 (`3370ms` — lihat Bagian 7).
- **Verifikasi Cabang `expired` Zero-Footprint:** Transaksi SQL `BEGIN; ... ROLLBACK;` membuktikan `preview_household_invitation` mengembalikan `'expired'` dengan seluruh metadata `NULL` dan `accept_household_invitation` melempar `INVITATION_EXPIRED` (`EXPIRED_BRANCH_VERIFIED`).
- **Regresi Penuh:** Phase 1/1.1 (**17/17**), Phase 2A (**3/3**), Phase 2B (**4/4**), dan Phase 2C (**8/8**) seluruhnya lulus tanpa regresi.

*(Catatan cleanup: `public.audit_logs` bersifat immutable dan tidak dimodifikasi/dihapus; preferensi `active_household_id` kelima akun uji dipulihkan di `afterAll`.)*

---

## 7. Bukti Concurrency Testing (2 Proses OS Node.js Terpisah)

Menggunakan worker terpisah [`tests/integration/helpers/accept-invitation-worker.mjs`](../tests/integration/helpers/accept-invitation-worker.mjs) yang di-spawn via `child_process.spawn(process.execPath, ...)` dengan barrier `startAtEpochMs`:
1. **2 pengguna berbeda (`Cici` & `Dodi`) berebut 1 token single-use:** PID berbeda, tepat **1** sukses (`role: "member"`), tepat **1** gagal `INVITATION_ALREADY_USED`; `status = 'accepted'`, `use_count = 1`, total anggota household = `2` (`Ani` + 1 pemenang) (`3558ms`, **PASS**).
2. **1 pengguna (`Dodi`) mengirim 2 token valid berbeda ke household yang sama:** PID berbeda, diserialisasi `acquire_household_ledger_lock`, tepat **1** sukses, tepat **1** gagal `ALREADY_HOUSEHOLD_MEMBER`; status undangan = `['accepted', 'pending']` (undangan kedua tidak terbakar), tepat **1** baris membership untuk `Dodi`, dan `Eka` melihat `0` baris lintas household (`3370ms`, **PASS**).

---

## 8. Verifikasi Build, Unit Test, Secret Scan & HTTP Probes

| Pemeriksaan | Hasil |
| --- | --- |
| `npm.cmd run typecheck` | **Lulus** (Exit `0`) |
| `npm.cmd test` (unit) | **Lulus** — **16 file / 108 test** (termasuk 11 test baru Phase 2D: RPC mappers, crypto/schema/status/error scrubbing, queries & actions) |
| `npm.cmd run lint` | **Lulus** (Exit `0`, 0 error, 0 warning) |
| `npm.cmd run build` | **Lulus** (`Next.js 15.5.31`, `/join` `1.91 kB`, `/h/[householdId]/members` `4.89 kB`, `/onboarding` `3.55 kB`, Middleware `121 kB`) |
| Secret scan `.next/static` | **`SECRET_SCAN_CLEAN`** |
| HTTP Probe — Guest `/join?token=...` | **`307`** -> `/login?next=%2Fjoin%3Ftoken%3D...` (`private, no-cache, no-store`) |
| HTTP Probe — Guest `/h/[id]/members` | **`307`** -> `/login?next=%2Fh%2F...%2Fmembers` |
| HTTP Probe — Auth `/onboarding?mode=create` | **`200 OK`**, `hasJoinCodeForm: true`, `hasServiceRoleLeak: false` |
| HTTP Probe — Auth `/join` (entry) | **`200 OK`**, `hasNoReferrerMeta: true`, `hasJoinCodeForm: true` |
| HTTP Probe — Auth `/join?token=VALID` | **`200 OK`**, `hasNoReferrerMeta: true`, `hasHouseholdName: true`, `hasAcceptCta: true`, `leaksTokenHash: false` |
| HTTP Probe — Auth `/join?token=INVALID` | **`200 OK`**, `hasNoReferrerMeta: true`, `hasNotFoundAlert: true`, `hasHouseholdName: false`, `leaksTokenHash: false` |
| HTTP Probe — Auth Admin `/h/[ownId]/members` | **`200 OK`**, `hasCreateInviteForm: true`, `hasCodeHint: true`, `leaksTokenHash: false`, `hasServiceRoleLeak: false` |
| HTTP Probe — Auth Foreign `/h/[aniId]/members` | **`200`** (streamed `NEXT_REDIRECT`), `hasHouseholdName: false`, `hasCreateInviteForm: false`, `hasCodeHint: false`, `leaksTokenHash: false` |

*(Catatan: undangan sintetis sementara yang dibuat untuk HTTP probe langsung dicabut kembali di blok `finally`.)*

---

## 9. Daftar File yang Berubah

**Migrasi & Types:**
- [`supabase/migrations/00010_household_invitation_rpcs_and_guards.sql`](../supabase/migrations/00010_household_invitation_rpcs_and_guards.sql) *(baru)*
- [`src/types/database.types.ts`](../src/types/database.types.ts)
- [`src/lib/supabase/rpc.ts`](../src/lib/supabase/rpc.ts)

**Modul & UI Phase 2D:**
- [`src/features/households/constants.ts`](../src/features/households/constants.ts)
- [`src/features/households/invitation-crypto.ts`](../src/features/households/invitation-crypto.ts) *(baru)*
- [`src/features/households/invitation-schemas.ts`](../src/features/households/invitation-schemas.ts) *(baru)*
- [`src/features/households/invitation-errors.ts`](../src/features/households/invitation-errors.ts) *(baru)*
- [`src/features/households/invitation-service.ts`](../src/features/households/invitation-service.ts) *(baru)*
- [`src/features/households/invitation-queries.ts`](../src/features/households/invitation-queries.ts) *(baru)*
- [`src/features/households/invitation-actions.ts`](../src/features/households/invitation-actions.ts) *(baru)*
- [`src/features/households/components/create-invitation-form.tsx`](../src/features/households/components/create-invitation-form.tsx) *(baru)*
- [`src/features/households/components/revoke-invitation-button.tsx`](../src/features/households/components/revoke-invitation-button.tsx) *(baru)*
- [`src/features/households/components/accept-invitation-form.tsx`](../src/features/households/components/accept-invitation-form.tsx) *(baru)*
- [`src/app/(dashboard)/h/[householdId]/page.tsx`](../src/app/(dashboard)/h/%5BhouseholdId%5D/page.tsx)
- [`src/app/(dashboard)/h/[householdId]/members/page.tsx`](../src/app/(dashboard)/h/%5BhouseholdId%5D/members/page.tsx), [`loading.tsx`](../src/app/(dashboard)/h/%5BhouseholdId%5D/members/loading.tsx), [`error.tsx`](../src/app/(dashboard)/h/%5BhouseholdId%5D/members/error.tsx) *(baru)*
- [`src/app/join/page.tsx`](../src/app/join/page.tsx), [`loading.tsx`](../src/app/join/loading.tsx), [`error.tsx`](../src/app/join/error.tsx) *(baru)*
- [`src/app/(onboarding)/onboarding/page.tsx`](../src/app/(onboarding)/onboarding/page.tsx)

**Pengujian & Dokumentasi:**
- [`tests/unit/supabase-rpc-mappers.test.ts`](../tests/unit/supabase-rpc-mappers.test.ts)
- [`tests/unit/invitation-crypto-and-schemas.test.ts`](../tests/unit/invitation-crypto-and-schemas.test.ts) *(baru)*
- [`tests/unit/invitation-queries-and-actions.test.ts`](../tests/unit/invitation-queries-and-actions.test.ts) *(baru)*
- [`tests/integration/helpers/accept-invitation-worker.mjs`](../tests/integration/helpers/accept-invitation-worker.mjs) *(baru)*
- [`tests/integration/phase2d-invitation-flow.integration.test.ts`](../tests/integration/phase2d-invitation-flow.integration.test.ts) *(baru)*
- [`docs/DATABASE_SCHEMA.md`](../docs/DATABASE_SCHEMA.md)
- [`docs/SECURITY_REVIEW.md`](../docs/SECURITY_REVIEW.md)
- `docs/PHASE2D_COMPLETION_REPORT.md` *(dokumen ini)*

---

## 10. Risiko yang Tersisa

1. **Rate Limiting Terdistribusi:** Belum ada rate limiter lintas-instance (mis. Upstash/Redis) pada `/join` — dimitigasi dengan entropi token 256-bit, entropi kode 60-bit tanpa bias, hashing SHA-256, masa berlaku maks. 30 hari, dan single-use strict.
2. **Streamed `NEXT_REDIRECT` (`REDIR-01`):** Perilaku standar `loading.tsx` di `/h/[householdId]/members` (terverifikasi aman dengan `Cache-Control: private, no-cache, no-store` dan nol kebocoran data lintas household).
3. **`auth_leaked_password_protection`:** Pengaturan Dashboard Supabase Auth (sebelumnya sudah didokumentasikan pada [`SECURITY_REVIEW.md`](./SECURITY_REVIEW.md)).
4. **Data Uji Staging:** Data sintetis uji tetap berada di staging `rmczgjbaeozflinrbgrk` karena `public.audit_logs` bersifat *immutable*.

---

**Keputusan Akhir: `READY FOR REVIEW`** — Pengerjaan berhenti di akhir Phase 2D. Phase 2E belum dimulai.
