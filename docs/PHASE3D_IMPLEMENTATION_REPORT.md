# Laporan Implementasi Phase 3D — Chore Scheduler

- **Proyek:** KosMate (`Live Together. Manage Smarter.`)
- **Subphase:** Phase 3D — Chore Scheduler (+ Guided Auto-Open Manual Smoke Test)
- **Target Supabase Live:** `kosmate` (`rmczgjbaeozflinrbgrk`, PostgreSQL `17.12.0.012`, `ap-southeast-1`)
- **Baseline Migration:** `00001` – `00011` (`00011_phase3_expense_idempotency`, version `20270102085310`, **tidak ada perubahan migration**)
- **Tanggal Laporan:** 2027-01-02
- **Status Akhir:** `READY FOR PHASE 3D REVIEW`

---

## 1. Ringkasan Fitur yang Diimplementasikan

Modul **Chore Scheduler** telah diimplementasikan secara *end-to-end* di `/h/[householdId]/chores` terhubung langsung ke Supabase aktual (tanpa mock backend) dengan 3 tab berbasis query URL (`?tab=upcoming|history|templates`):

| Modul | Status | Ringkasan Implementasi |
|---|---|---|
| **A. Tab 1 — Mendatang & Terlambat (`?tab=upcoming`)** | `PASS` | Daftar `chore_assignments` berstatus `pending`, urut `due_at ASC` dengan pagination terbatas (`15`/halaman). Indikator `Terlambat` (`overdue`), `Segera Jatuh Tempo` (`<= 24 jam`), dan `Menunggu` mengikuti zona waktu kelompok kos. Filter cepat (`Semua`, `Tugas Saya`, `Terlambat`) + filter per anggota. Dialog **Tandai Selesai** lewat RPC resmi `complete_chore_and_schedule_next` (menampilkan banner otomatis saat siklus berulang berikutnya terbuat). Dialog **Jadwalkan Piket** & **Hapus Jadwal** khusus Admin. |
| **B. Tab 2 — Riwayat Selesai (`?tab=history`)** | `PASS` | Daftar `chore_assignments` berstatus `completed`, urut `completed_at DESC`, pagination terbatas (`15`/halaman), filter anggota & periode bulan (`YYYY-MM`, rentang UTC dikonversi di zona waktu kos). Menampilkan tugas, penanggung jawab, siapa yang menyelesaikan (`completed_by`), waktu selesai, dan catatan penyelesaian. |
| **C. Tab 3 — Tugas Master (`?tab=templates`)** | `PASS` | Menampilkan daftar `public.chores` (judul, deskripsi, frekuensi `Sekali`/`Harian`/`Mingguan`/`Bulanan`, status `Aktif`/`Nonaktif`, jumlah jadwal aktif & riwayat). **Mode Admin:** dialog **Tambah Tugas Master**, **Edit Tugas** (termasuk toggle `Aktif`/`Nonaktif`), **Jadwalkan Piket**, dan **Hapus Tugas** (dengan peringatan `ON DELETE CASCADE` bila memiliki jadwal/riwayat). **Mode Member:** tampilan *read-only* (`Hanya Baca`). |
| **D. Navigasi & Mobile 5 Slot (`375px`)** | `PASS` | Mendaftarkan `"/chores"` pada `ALLOWED_HOUSEHOLD_SUBPATHS`, helper `buildHouseholdChoresPath`, dan sanitasi anti open-redirect (`//evil.com/chores` → `""`). Menambahkan `Jadwal Piket` pada sidebar desktop (6 item) dan header ringkasan `/h/[householdId]`. Mobile bottom nav tetap rapi **5 slot** (`grid-cols-5`: `Ringkasan`, `Pengeluaran`, `Tagihan`, `Piket`, `Anggota`), sementara ikon **Profil & Privasi** (`UserCircle2`) dan **Pengaturan Kos** (`Settings`) ditempatkan berdampingan di sticky top bar mobile sehingga seluruh halaman tetap 1-tap accessible. |

---

## 2. Daftar File Baru dan File yang Dimodifikasi

### File Baru (21 file)
- **App Router (`/h/[householdId]/chores`):**
  - `src/app/(dashboard)/h/[householdId]/chores/page.tsx`
  - `src/app/(dashboard)/h/[householdId]/chores/loading.tsx`
  - `src/app/(dashboard)/h/[householdId]/chores/error.tsx`
- **Feature Layer (`src/features/chores/`):**
  - `src/features/chores/constants.ts`
  - `src/features/chores/errors.ts`
  - `src/features/chores/schemas.ts`
  - `src/features/chores/queries.ts`
  - `src/features/chores/service.ts`
  - `src/features/chores/actions.ts`
- **UI Components (`src/features/chores/components/`):**
  - `src/features/chores/components/chores-feedback-context.tsx`
  - `src/features/chores/components/chore-status-badge.tsx`
  - `src/features/chores/components/chore-template-dialogs.tsx`
  - `src/features/chores/components/schedule-chore-dialog.tsx`
  - `src/features/chores/components/complete-chore-dialog.tsx`
  - `src/features/chores/components/delete-chore-assignment-dialog.tsx`
  - `src/features/chores/components/upcoming-chores-tab.tsx`
  - `src/features/chores/components/chore-history-tab.tsx`
  - `src/features/chores/components/chore-templates-tab.tsx`
- **Pengujian:**
  - `tests/unit/chore-schemas-and-errors.test.ts`
  - `tests/unit/chore-ui-and-navigation.test.ts`
  - `tests/integration/phase3d-chores.integration.test.ts`

### File yang Dimodifikasi (6 file)
- `src/lib/supabase/rpc.ts` (penyempurnaan nullability `notes?: string | null` & guard `!data[0]?.completed_assignment_id` pada `rpcCompleteChoreAndScheduleNext`)
- `src/features/households/constants.ts` (`ALLOWED_HOUSEHOLD_SUBPATHS` += `"/chores"`, `buildHouseholdChoresPath`, `sanitizeHouseholdSubpath`)
- `src/features/households/components/household-nav-links.tsx` (`Jadwal Piket` sidebar desktop + `Piket` menggantikan slot mobile ke-4 agar tetap `grid-cols-5`)
- `src/app/(dashboard)/h/[householdId]/layout.tsx` (menambahkan tombol ikon **Profil & Privasi** pada sticky top bar mobile di sebelah **Pengaturan Kos**)
- `src/app/(dashboard)/h/[householdId]/page.tsx` (tombol aksi cepat `Jadwal Piket` di header ringkasan kos)
- `tests/unit/supabase-rpc-mappers.test.ts` (penambahan test ke-10 untuk `rpcCompleteChoreAndScheduleNext` tanpa mengubah 9 test lama)

### Verifikasi File Terproteksi (0 perubahan)
`git diff --stat supabase/migrations package.json package-lock.json src/features/expenses/components/split-preview-workbench.tsx src/features/households/invitation-queries.ts` → kosong (`PROTECTED_DIFF_EXIT=0`). Tidak ada migration baru, tidak ada perubahan `00001`–`00011`, dan `recharts` tidak dipasang.

---

## 3. Verifikasi Kontrak Database & Integrasi RPC `complete_chore_and_schedule_next`

Verifikasi katalog langsung terhadap Supabase `rmczgjbaeozflinrbgrk` sebelum implementasi:
- `chores_auth_crud = true` (dibatasi RLS: `SELECT` member aktif, `INSERT`/`UPDATE`/`DELETE` khusus admin aktif).
- `ca_auth_select = true`, `ca_auth_insert = true`, **`ca_auth_update = false` (HIGH-01 utuh!)**, `ca_auth_delete = true`.
- `executeCompleteChoreAssignmentForUser` **selalu** memanggil `rpcCompleteChoreAndScheduleNext` (`public.complete_chore_and_schedule_next`) — tidak pernah menjalankan `UPDATE` langsung ke `public.chore_assignments`.
- Teruji live bahwa upaya `budi.from("chore_assignments").update({ status: "completed" }).eq("id", firstAssignmentId)` ditolak PostgreSQL dengan SQLSTATE **`42501`** (`permission denied`).
- Teruji live bahwa menyelesaikan tugas `weekly` melalui RPC menghasilkan `status = 'completed'`, `completed_by = budiId`, `completed_at IS NOT NULL`, `notes` tersimpan, **serta** membuat `nextAssignmentId` otomatis dengan `scheduled_date = +7 hari` (`status = 'pending'`).

---

## 4. Verifikasi Keamanan, RBAC & Navigasi Mobile 5 Slot

| Aspek Keamanan | Status | Bukti |
|---|---|---|
| Autentikasi server `getUser()` & URL-first membership | `PASS` | Seluruh halaman dan Server Action memverifikasi `supabase.auth.getUser()` + active membership pada `householdId` di URL. |
| RBAC Master Chores (`public.chores`) | `PASS` | Admin berhasil buat/ubah/nonaktifkan; member non-admin (`FORBIDDEN_NOT_ADMIN`) dan user lintas-kos (`FORBIDDEN_NOT_MEMBER`) ditolak (teruji live). |
| RBAC Jadwal (`chore_assignments` `INSERT`/`DELETE`) | `PASS` | Non-admin ditolak menjadwalkan; tugas `nonaktif` ditolak `CHORE_INACTIVE`; duplikasi `(chore_id, scheduled_date)` ditolak `DUPLICATE_CHORE_CYCLE` (`23505`); jadwal `completed` ditolak dihapus via `deletePending` (`CHORE_ASSIGNMENT_NOT_PENDING`). |
| RBAC Penyelesaian (`complete_chore_and_schedule_next`) | `PASS` | Penerima tugas (`Budi`) berhasil; anggota pihak ketiga (`Cici`) ditolak `FORBIDDEN_NOT_ASSIGNEE_OR_ADMIN`; user lintas-kos (`Eka`) ditolak `FORBIDDEN_NOT_MEMBER` (teruji live). |
| Proteksi HIGH-01 Direct `UPDATE` | `PASS` | Direct `UPDATE` pada `public.chore_assignments` ditolak PostgreSQL (`42501`, teruji live). |
| Isolasi Lintas-Household | `PASS` | User Kos B (`Eka`) membaca `0` baris pada `chores` dan `chore_assignments` Kos A; `sanitizeHouseholdSubpath("//evil.com/chores")` mengembalikan `""`. |
| Navigasi Mobile `375px` | `PASS` | Mobile bottom nav tetap tepat 5 slot (`grid-cols-5`: `Ringkasan`, `Pengeluaran`, `Tagihan`, `Piket`, `Anggota`), teruji unit test; `Profil & Privasi` dan `Pengaturan Kos` tersedia di sticky top bar mobile. |

---

## 5. Daftar Test Case Baru & Hasil Aktual

### Unit & UI Tests (`Vitest` — `npm.cmd test`)
- `tests/unit/supabase-rpc-mappers.test.ts` (**10 tests**, `PASS`) — termasuk test baru `rpcCompleteChoreAndScheduleNext` (`notes`, normalisasi `null`, `EMPTY_RPC_RESPONSE`, `CHORE_ALREADY_COMPLETED`, `FORBIDDEN_NOT_ASSIGNEE_OR_ADMIN`).
- `tests/unit/chore-schemas-and-errors.test.ts` (**4 tests**, `PASS`) — skema Zod (`create`/`update`/`schedule`/`complete`), konversi timezone `Asia/Jakarta`/`Asia/Makassar`/`Asia/Jayapura`, batas bulan kabisat (`2028-02`) vs non-kabisat (`2027-02`), klasifikasi urgensi (`completed`/`overdue`/`due_soon`/`upcoming`), sanitasi query param, error mapping Bahasa Indonesia aman (`23505`, `42501`, tanpa kebocoran SQL), dan scoped state.
- `tests/unit/chore-ui-and-navigation.test.ts` (**3 tests**, `PASS`) — render 3 tab (`upcoming`, `history`, `templates`), badge `Terlambat`, gating tombol Admin vs Assignee vs pihak ketiga, mode Member `Hanya Baca`, empty state, `loading.tsx` (`aria-busy="true"`), `error.tsx` tersanitasi, sanitasi subpath `/chores`, dan verifikasi `grid-cols-5` + 5 tautan termasuk `Piket`.

### Live Supabase Integration Test (`tests/integration/phase3d-chores.integration.test.ts` — **3 tests**, `6.134s`, `PASS`)
1. `allows admin to create, update, and deactivate master chores while rejecting non-admin and cross-household callers` — `PASS` (`1288ms`).
2. `schedules assignments, enforces unique cycle & active chore guards, and blocks non-admin/foreign inserts` — `PASS` (`967ms`).
3. `enforces HIGH-01 direct UPDATE revocation, completes via RPC with auto next cycle, and isolates households` — `PASS` (`1781ms`).

---

## 6. Hasil Regression Phase 0–3C + DB-GAP-01

| Suite | File | Jumlah Test | Status | Durasi |
|---|---:|---:|---|---|
| Unit & UI Regression (`npm.cmd test`) | `27/27` | `166/166` | `PASS` | `11.40s` |
| Live Integration (`task-845` + rerun file ECONNRESET `task-850`) | `11/11` | `71/71` | `PASS` | `155.44s` + `9.03s` |

Rincian per file suite integrasi live:
- `phase1-rls-and-rpc.integration.test.ts`: `17` tests (`34229ms`) — `PASS` (`task-845`)
- `phase2a-auth.integration.test.ts`: `3` tests (`1255ms`) — `PASS` (`task-845`)
- `phase2b-profile-privacy.integration.test.ts`: `4` tests (`5918ms`) — `PASS` (`task-845`)
- `phase2c-household-onboarding.integration.test.ts`: `8` tests (`10185ms`) — `PASS` (`task-845`)
- `phase2d-invitation-flow.integration.test.ts`: `6` tests (`12566ms`) — `PASS` (`task-845`)
- `phase2e-multi-household-context.integration.test.ts`: `5` tests (`12284ms`) — `PASS` (`task-845`)
- `phase3a-expense-idempotency.integration.test.ts` (DB-GAP-01 `EXP-IDEM-01..14`): `15` tests (`21358ms`) — `PASS` (`task-845`)
- `phase3a-expenses.integration.test.ts`: `4` tests (`7916ms`) — `PASS` (`task-850`; pada `task-845` terhenti di `beforeAll` akibat `read ECONNRESET` TLS sementara, lalu lulus bersih `4/4` saat dijalankan ulang)
- `phase3b-settlements.integration.test.ts`: `3` tests (`13339ms`) — `PASS` (`task-845`)
- `phase3c-household-settings-and-lifecycle.integration.test.ts`: `3` tests (`6349ms`) — `PASS` (`task-845`)
- `phase3d-chores.integration.test.ts`: `3` tests (`6134ms`) — `PASS` (`task-845`)

---

## 7. Hasil Typecheck, ESLint, Production Build, Secret Scan & npm audit

| Pemeriksaan | Perintah | Hasil | Status |
|---|---|---|---|
| TypeScript Typecheck | `npm.cmd run typecheck` (`tsc --noEmit`) | `0` error (`EXIT_TYPECHECK=0`) | `PASS` |
| ESLint | `npm.cmd run lint` (`eslint .`) | `0` error, `0` warning (`EXIT_LINT=0`) | `PASS` |
| Production Build | `npm.cmd run build` (`next build`) | Sukses (`EXIT_BUILD=0`); `/h/[householdId]/chores` dynamic `ƒ` (`11.4 kB`, First Load JS `128 kB`) | `PASS` |
| Secret Scan | PowerShell `Select-String` pada `src/` dan `.next/static/` | `SRC_MATCHES=0`, `STATIC_MATCHES=0` | `PASS` |
| Dependency Security Audit | `npm.cmd audit` | `found 0 vulnerabilities` (`EXIT_AUDIT=0`) | `PASS` |

---

## 8. Known Limitations / Remaining Findings

- **Perbaikan UX hasil uji manual Phase 3D:**
  - Menambahkan `ChoresFeedbackProvider` dan `ChoresFeedbackBannerSlot` (`src/features/chores/components/chores-feedback-context.tsx`) serta memindahkan pemanggilan banner hijau ke wrapper async `useActionState` di seluruh dialog piket (`complete`, `schedule`, `delete`, dan `create`/`edit`/`delete` tugas master) sehingga notifikasi hijau tetap tampil meskipun baris tugas langsung ter-unmount akibat `revalidatePath`.
  - Memperkaya `ChoreTemplateView` (`src/features/chores/queries.ts`) dengan `pendingAssignments` agar tab **Tugas Master** menampilkan chip penanggung jawab aktif (`Ditugaskan ke:`) dan menambahkan ringkasan pilihan anggota langsung di dalam dialog **Jadwalkan Piket**.
- **Cek cepat manual browser untuk Phase 3D (verifikasi ulang):** `NOT VERIFIED` — menunggu verifikasi ulang oleh user pada `http://localhost:3000/h/f2f4eae7-1f53-493a-919c-127dbf71dd4a/chores?tab=templates` dan `?tab=upcoming`.
- **Gangguan TLS sementara saat `task-845`:** `phase3a-expenses.integration.test.ts` sempat mengalami `read ECONNRESET` pada setup `beforeAll` saat suite penuh berjalan, lalu langsung lulus bersih `4/4` pada rerun terpisah (`task-850`).
- **Peringatan ESM Vitest (existing):** Peringatan non-blocking `configLoader: 'native'` terkait `vitest.config.ts` dan `vitest.integration.config.ts` dibiarkan agar `package.json` tetap utuh.
- **Scope Phase berikutnya:** Phase 3E (Dashboard KPI/Charts & Monthly Reports) serta library `recharts` **belum dimulai** sesuai strict scope.

---

**STOP GATE:** Menunggu hasil cek cepat browser Anda dan persetujuan review atas laporan ini sebelum melanjutkan ke Phase 3E.
