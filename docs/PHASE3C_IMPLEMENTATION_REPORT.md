# Laporan Implementasi Phase 3C — Household Settings & Member Lifecycle

- **Proyek:** KosMate (`Live Together. Manage Smarter.`)
- **Subphase:** Phase 3C — Household Settings & Member Lifecycle (+ Assisted Manual Smoke Test)
- **Target Supabase Live:** `kosmate` (`rmczgjbaeozflinrbgrk`, PostgreSQL `17.12.0.012`, `ap-southeast-1`)
- **Baseline Migration:** `00001` – `00011` (`00011_phase3_expense_idempotency`, version `20270102085310`, **tidak ada perubahan migration**)
- **Tanggal Laporan:** 2027-01-02
- **Status Akhir:** `READY FOR PHASE 3C REVIEW`

---

## 1. Ringkasan Fitur yang Diimplementasikan

| Modul | Status | Ringkasan Implementasi |
|---|---|---|
| **A. Household Settings (`/h/[householdId]/settings`)** | `PASS` | Menampilkan ringkasan metadata kelompok kos (tanggal dibuat, pembaruan terakhir, zona waktu pelaporan, komposisi anggota aktif/admin/mantan, peran pengguna saat ini). **Mode Admin:** form edit `name`, `timezone` (preset Indonesia `Asia/Jakarta`, `Asia/Makassar`, `Asia/Jayapura` + fallback zona waktu aktif saat ini), `address`, dan `description` dengan validasi Zod client/server, feedback sukses/error, dan pencegahan double-submit. **Mode Member Non-Admin:** tampilan *read-only* rapi dengan penjelasan hak akses khusus Admin serta bagian aksi **Keluar dari Kos**. |
| **B. Member Lifecycle (`/h/[householdId]/members` & `/settings`)** | `PASS` | Melengkapi halaman `/h/[householdId]/members` tanpa merusak fitur undangan Phase 2D: (1) Daftar anggota aktif dilengkapi indikator kesiapan keluar/nonaktif (`tabular-money`: `Saldo Impas (Rp 0)` / `Saldo +Rp ...` / `Saldo -Rp ...`, `Ada Pelunasan Pending`, `Admin Tunggal`); (2) Dialog aksesibel **Ubah Role** (`role="dialog"`, `aria-modal="true"`, `Escape`) khusus Admin via `update_household_member_role`; (3) Dialog aksesibel **Nonaktifkan Anggota** (soft-deactivation, bukan hard `DELETE`) khusus Admin terhadap anggota lain via `deactivate_or_leave_member`; (4) Dialog **Keluar dari Kos** bagi member maupun admin dengan redirect aman ke `/h/[householdLain]?left=1` atau `/onboarding?left=1`; (5) Bagian khusus **Mantan Penghuni (`inactive`)** menampilkan peran lama, `Bergabung`, `Keluar (left_at)`, dan menyembunyikan PII. |
| **C. Navigasi & Household Switcher** | `PASS` | Menambahkan `"/settings"` pada `ALLOWED_HOUSEHOLD_SUBPATHS`, helper `buildHouseholdSettingsPath`, dan sanitasi subpath anti open-redirect (`//evil.com/settings` → `""`). Menambahkan tautan `Pengaturan Kos` di desktop sidebar (5 item), header ringkasan kos `/h/[householdId]`, dan halaman `/members`, serta ikon kompak `Settings` di sticky top bar mobile agar mobile bottom nav tetap rapi maksimal **5 slot** (`grid-cols-5`: `Ringkasan`, `Pengeluaran`, `Tagihan`, `Anggota`, `Profil`). Dilengkapi `loading.tsx` (`aria-busy="true"`), `error.tsx` tersanitasi, dan alert konfirmasi `?left=1` pada `/h/[householdId]` dan `/onboarding`. |

---

## 2. Daftar File Baru dan File yang Dimodifikasi

### File Baru (14 file)
- **App Router (`/h/[householdId]/settings`):**
  - `src/app/(dashboard)/h/[householdId]/settings/page.tsx`
  - `src/app/(dashboard)/h/[householdId]/settings/loading.tsx`
  - `src/app/(dashboard)/h/[householdId]/settings/error.tsx`
- **Feature Layer (`src/features/households/`):**
  - `src/features/households/lifecycle-errors.ts`
  - `src/features/households/lifecycle-schemas.ts`
  - `src/features/households/lifecycle-queries.ts`
  - `src/features/households/lifecycle-service.ts`
  - `src/features/households/lifecycle-actions.ts`
- **UI Components (`src/features/households/components/`):**
  - `src/features/households/components/household-settings-form.tsx`
  - `src/features/households/components/member-role-dialog.tsx`
  - `src/features/households/components/deactivate-or-leave-dialog.tsx`
- **Pengujian:**
  - `tests/unit/household-settings-and-lifecycle-schemas.test.ts`
  - `tests/unit/household-settings-and-lifecycle-ui.test.ts`
  - `tests/integration/phase3c-household-settings-and-lifecycle.integration.test.ts`

### File yang Dimodifikasi (9 file)
- `src/lib/supabase/rpc.ts` (menambahkan `rpcUpdateHouseholdMemberRole`, `rpcDeactivateOrLeaveMember`, serta interface input/output strict)
- `src/features/households/constants.ts` (`ALLOWED_HOUSEHOLD_SUBPATHS` += `"/settings"`, `buildHouseholdSettingsPath`, `sanitizeHouseholdSubpath`)
- `src/features/households/components/household-nav-links.tsx` (menambahkan `Pengaturan Kos` pada sidebar desktop; menjaga 5 slot mobile bottom nav tetap rapi)
- `src/app/(dashboard)/h/[householdId]/layout.tsx` (menambahkan tombol ikon kompak `Pengaturan Kos` pada top bar mobile)
- `src/app/(dashboard)/h/[householdId]/page.tsx` (tombol aksi cepat `Pengaturan Kos` + banner sukses `?left=1`)
- `src/app/(dashboard)/h/[householdId]/members/page.tsx` (indikator kesiapan keluar, dialog ubah role / nonaktifkan / keluar kos, dan bagian `Mantan Penghuni` dengan `left_at`; mempertahankan `CreateInvitationForm` & `RevokeInvitationButton` Phase 2D)
- `src/app/(onboarding)/onboarding/page.tsx` (banner sukses `?left=1`)
- `tests/unit/supabase-rpc-mappers.test.ts` (menambahkan test ke-9 untuk 2 wrapper RPC lifecycle tanpa mengubah 8 test lama)
- `tests/unit/household-ui-isolation.test.ts` (penambahan mock tabel `household_member_balances` dan `then` pada `household_members` tanpa mengubah assertion lama)

### Verifikasi File Terproteksi (0 perubahan)
`git diff --stat supabase/migrations package.json package-lock.json src/features/expenses/components/split-preview-workbench.tsx src/features/households/invitation-queries.ts` → kosong (`PROTECTED_DIFF_EXIT=0`). Tidak ada perubahan migration `00001`–`00011`, tidak ada perubahan `package.json`/`package-lock.json`, dan `recharts` tidak dipasang.

---

## 3. Integrasi RPC & Update Household Settings

| Operasi | Kontrak Backend | Wrapper / Service | Detail Keamanan & Kontrak |
|---|---|---|---|
| **Update Pengaturan Kos** | `UPDATE public.households` (RLS `households_update_admin` + trigger `trg_households_guard` + `trg_households_audit`) | `executeUpdateHouseholdSettingsForUser` (`lifecycle-service.ts`) | Hanya mengirim `{ name, timezone, address, description }`; kolom sistem (`id`, `created_by`, `created_at`) tidak pernah disentuh. Validasi `isValidIanaTimezone` di Zod dan `pg_catalog.pg_timezone_names` di DB. Menolak `0` baris hasil filter RLS sebagai `FORBIDDEN_NOT_ADMIN`. |
| **Ubah Role Anggota** | RPC `public.update_household_member_role(p_household_id, p_target_user_id, p_new_role)` | `rpcUpdateHouseholdMemberRole` (`src/lib/supabase/rpc.ts`) | Return `{ userId, role }`; menegakkan `FORBIDDEN_NOT_ADMIN`, `MEMBER_NOT_ACTIVE`, dan `LAST_ADMIN_CANNOT_LEAVE_OR_DEMOTE`. |
| **Nonaktifkan / Keluar Kos** | RPC `public.deactivate_or_leave_member(p_household_id, p_target_user_id)` | `rpcDeactivateOrLeaveMember` (`src/lib/supabase/rpc.ts`) | Return `{ userId, status, leftAt }`; *soft-deactivation* (`status = 'inactive'`, `left_at = now()`), menegakkan `NON_ZERO_BALANCE_OR_PENDING` dan `LAST_ADMIN_CANNOT_LEAVE_OR_DEMOTE`. |
| **Direktori & Privasi** | RPC `public.get_household_member_directory(p_household_id)` + `household_members.left_at` + `public.household_member_balances` | `getHouseholdMembersLifecycleSupplement` (`lifecycle-queries.ts`) | Masking `phone` dan `payment_info` tetap ditentukan oleh RPC DB; bagi `inactive`, kontak & info pembayaran selalu `NULL`. |

---

## 4. Verifikasi Keamanan, RBAC, Privasi & Safe Redirect Pasca-Keluar

| Aspek Keamanan | Status | Bukti |
|---|---|---|
| Autentikasi server `getUser()` & URL-first context | `PASS` | Seluruh halaman (`/settings`, `/members`) dan Server Action memverifikasi `supabase.auth.getUser()` dan membership aktif `householdId` di URL. |
| RBAC Update Pengaturan Kos | `PASS` | Admin berhasil mengubah `name`, `timezone`, `address`, `description`; member non-admin ditolak `FORBIDDEN_NOT_ADMIN`, user lintas-kos ditolak `FORBIDDEN_NOT_MEMBER`, timezone tidak valid ditolak Zod dan trigger DB `INVALID_TIMEZONE`. |
| RBAC Ubah Role & Proteksi Admin Tunggal | `PASS` | Member non-admin ditolak `FORBIDDEN_NOT_ADMIN`; penurunan role admin tunggal ditolak `LAST_ADMIN_CANNOT_LEAVE_OR_DEMOTE`; promosi ke 2 admin lalu penurunan kembali berjalan mulus. |
| Guard Saldo `Rp 0` / Pending & Soft-Deactivation | `PASS` | Keluar/nonaktif ditolak `NON_ZERO_BALANCE_OR_PENDING` saat saldo bukan `Rp 0` atau masih ada settlement `pending`; berhasil setelah lunas (`status = 'inactive'`, `left_at IS NOT NULL`). |
| Penguncian RLS Pasca-Keluar | `PASS` | Mantan anggota (Budi) menerima `[]` saat membaca `public.households` kos lama dan ditolak `FORBIDDEN_NOT_MEMBER` pada `get_household_member_directory`. Zero-sum ledger `SUM(confirmed_balance) === 0n` tetap terjaga. |
| Privasi Direktori & Sanitasi Subpath | `PASS` | Kontak dan `payment_info` mantan anggota selalu `null`. `sanitizeHouseholdSubpath("//evil.com/settings")` mengembalikan `""`. |
| Safe Redirect Pasca-Keluar Kos | `PASS` | Jika masih ada kos aktif lain → `/h/[otherId]?left=1` (terbukti live: Budi diarahkan ke `/h/${hhBudiOtherId}?left=1`); jika tidak ada kos aktif tersisa → `/onboarding?left=1`. |
| Pemetaan Error Bahasa Indonesia Aman | `PASS` | Seluruh kode DB/SQLSTATE dipetakan ke pesan ramah Bahasa Indonesia tanpa membocorkan SQL, nama tabel, atau stack trace. |
| Kompatibilitas Undangan Phase 2D | `PASS` | `create_household_invitation` dan `revoke_household_invitation` lulus di integration test Phase 3C dan Phase 2D. |

---

## 5. Daftar Test Case Baru & Hasil Aktual

### Unit & UI Tests (`Vitest` — `npm.cmd test`)
- `tests/unit/supabase-rpc-mappers.test.ts` (**9 tests**, `PASS`) — mencakup test baru untuk `rpcUpdateHouseholdMemberRole` & `rpcDeactivateOrLeaveMember` (success mapping, `EMPTY_RPC_RESPONSE`, dan error propagation `LAST_ADMIN_CANNOT_LEAVE_OR_DEMOTE` / `NON_ZERO_BALANCE_OR_PENDING`).
- `tests/unit/household-settings-and-lifecycle-schemas.test.ts` (**4 tests**, `PASS`) — validasi batas `updateHouseholdSettingsSchema`, timezone IANA, pemangkasan field sistem (`id`/`created_by`/`created_at`), skema role/leave, error mapping aman Bahasa Indonesia, dan scoped action state.
- `tests/unit/household-settings-and-lifecycle-ui.test.ts` (**4 tests**, `PASS`) — render `/settings` mode Admin vs Member read-only, render `/members` (aktif + `Mantan Penghuni` dengan `left_at`, gating role/nonaktifkan khusus Admin, `tabular-money`), `loading.tsx` (`aria-busy="true"`), `error.tsx` tersanitasi, sanitasi subpath `/settings`, dan resolusi redirect pasca-keluar.

### Live Supabase Integration Test (`tests/integration/phase3c-household-settings-and-lifecycle.integration.test.ts` — **3 tests**, `8.395s`, `PASS`)
1. `allows admin to update household settings, blocks non-admin and cross-household users, and rejects invalid timezones` — `PASS` (`8395ms` total suite file).
2. `enforces role transitions, rejects non-admin caller, and protects the last active admin` — `PASS`.
3. `enforces zero-balance/pending exit guards, locks out deactivated users via RLS, preserves ledger, and keeps Phase 2D invitations working` — `PASS`.

---

## 6. Hasil Regression Phase 0–3B + DB-GAP-01

| Suite | File | Jumlah Test | Status | Durasi |
|---|---:|---:|---|---|
| Unit & UI Regression (`npm.cmd test`) | `25/25` | `158/158` | `PASS` | `7.99s` |
| Live Integration (`npm.cmd run test:integration`) | `10/10` | `68/68` | `PASS` | `159.01s` |

Rincian integration suite live (`EXIT_INTEGRATION=0`, eksekusi penuh `task-736`):
- `phase1-rls-and-rpc.integration.test.ts`: `17` tests (`44451ms`) — `PASS`
- `phase2a-auth.integration.test.ts`: `3` tests (`1688ms`) — `PASS`
- `phase2b-profile-privacy.integration.test.ts`: `4` tests (`5357ms`) — `PASS`
- `phase2c-household-onboarding.integration.test.ts`: `8` tests (`16040ms`) — `PASS`
- `phase2d-invitation-flow.integration.test.ts`: `6` tests (`12690ms`) — `PASS`
- `phase2e-multi-household-context.integration.test.ts`: `5` tests (`12738ms`) — `PASS`
- `phase3a-expense-idempotency.integration.test.ts` (DB-GAP-01 `EXP-IDEM-01..14`): `15` tests (`24229ms`) — `PASS`
- `phase3a-expenses.integration.test.ts`: `4` tests (`9297ms`) — `PASS`
- `phase3b-settlements.integration.test.ts`: `3` tests (`17906ms`) — `PASS`
- `phase3c-household-settings-and-lifecycle.integration.test.ts`: `3` tests (`8395ms`) — `PASS`

---

## 7. Hasil Typecheck, ESLint, Production Build, Secret Scan & npm audit

| Pemeriksaan | Perintah | Hasil | Status |
|---|---|---|---|
| TypeScript Typecheck | `npm.cmd run typecheck` (`tsc --noEmit`) | `0` error (`EXIT_TYPECHECK=0`) | `PASS` |
| ESLint | `npm.cmd run lint` (`eslint .`) | `0` error, `0` warning (`EXIT_LINT=0`) | `PASS` |
| Production Build | `npm.cmd run build` (`next build`) | Sukses (`EXIT_BUILD=0`); `/h/[householdId]/settings` dynamic `ƒ` (`2.39 kB`, First Load JS `123 kB`) | `PASS` |
| Secret Scan | PowerShell `Select-String` pada `src/` dan `.next/static/` | `SRC_MATCHES=0`, `STATIC_MATCHES=0` | `PASS` |
| Dependency Security Audit | `npm.cmd audit` | `found 0 vulnerabilities` (`EXIT_AUDIT=0`) | `PASS` |

---

## 8. Known Limitations / Remaining Findings

- **Uji visual & interaktif browser manual (`375px` – `1440px`):** `NOT VERIFIED` — menunggu smoke test manual oleh user pada server lokal `http://localhost:3000`.
- **Catatan non-blocking pada suite lama DB-GAP-01 (`EXP-IDEM-05`/`06`):** Di lingkungan Windows, perbandingan `Date.now()` lintas dua proses OS Node.js terpisah (`maxReady <= minStart`) sesekali menunjukkan selisih *clock/timeOrigin* V8 sebesar `3–5ms` saat beban CPU paralel tinggi (mis. berbarengan dengan `next build`). Pada kedua kejadian tersebut, isolasi konkurensi dan atomisitas database tetap utuh (`1` winner, `0` duplikasi), dan pada eksekusi suite penuh bersih (`task-736`) seluruh `10/10` file (`68/68` test) lulus `PASS`. Test lama DB-GAP-01 tidak diubah sesuai batasan scope.
- **Peringatan ESM Vitest (existing):** Peringatan non-blocking `configLoader: 'native'` terkait `vitest.config.ts` dan `vitest.integration.config.ts` tetap dibiarkan agar `package.json` tidak berubah.
- **Scope Phase berikutnya:** Phase 3D (Chore Scheduler), Phase 3E (Dashboard & Monthly Reports), serta library `recharts` **belum dimulai** sesuai strict scope.

---

**STOP GATE:** Menunggu hasil uji manual di browser dan persetujuan review atas laporan ini sebelum melanjutkan ke Phase 3D.
