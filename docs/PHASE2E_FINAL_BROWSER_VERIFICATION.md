# KosMate — Phase 2E Final Browser Isolation Verification

**Tanggal:** 28 Desember 2026  
**Tujuan:** Menutup sisa keterbatasan `NV-2E-02` (isolasi multi-household pada runtime browser nyata) sebelum persetujuan final Phase 2E.  
**Target Proyek Supabase:** `kosmate` (`rmczgjbaeozflinrbgrk`, read-only)  
**Mode:** **Read-only** terhadap kode aplikasi, dependency, database, RLS, grants, policies, trigger, dan migrasi `00001`–`00010`.

---

## 1. Ringkasan Status Verifikasi Browser

| Pertanyaan Wajib | Jawaban Faktual |
| --- | --- |
| **Apakah browser automation tersedia?** | **Tidak tersedia pada sesi ini.** `package.json` tidak memasang framework E2E headless (`@playwright/test`, `cypress`, `puppeteer`) sesuai larangan penambahan dependency baru, dan tidak ada jendela browser bawaan IDE yang sedang terbuka/terhubung pada sesi ini untuk menjalankan navigasi otomatis. |
| **Apakah pengujian benar-benar menjalankan browser?** | **TIDAK.** Tidak ada halaman web yang dimuat di dalam mesin browser nyata selama sesi otomatis ini. Unit test (`vitest` + `react-dom/server`), integration test Supabase live, dan HTTP probes sebelumnya **bukan** pengujian E2E browser dan tidak diklaim sebagai E2E. |
| **Apakah soft-navigation berhasil diuji di browser nyata?** | **BELUM TERVERIFIKASI DI RUNTIME BROWSER (`NOT EXECUTED IN LIVE BROWSER`).** Mekanisme soft-navigation Next.js App Router telah diaudit langsung pada kode produksi (Bagian 3) dan dilengkapi protokol verifikasi manual 10 langkah yang dapat diulang di browser nyata (Bagian 4). |
| **Status kode & database** | **100% tidak diubah** — nol perubahan kode aplikasi, nol perubahan dependency, nol perubahan migration (`00001`–`00010`), dan nol mutasi database/RLS/grants/policies/trigger. |

---

## 2. Pemisahan Tegas: Bukti Non-Browser vs Bukti Runtime Browser

### A. Bukti Non-Browser yang Sudah Terverifikasi (BUKAN E2E)
Mengacu pada hasil [`docs/PHASE2E_REMEDIATION_REPORT.md`](./PHASE2E_REMEDIATION_REPORT.md):
- **Isolasi render SSR & struktur React `key`** ([`tests/unit/household-ui-isolation.test.ts`](../tests/unit/household-ui-isolation.test.ts), `4/4` lulus): merender `HouseholdLayout`, `HouseholdLandingPage`, dan `HouseholdMembersPage` untuk Alpha (`Admin Aktif`) lalu berpindah ke Beta (`Anggota Aktif`), memastikan tidak ada alamat, deskripsi, undangan, `BCA ALPHA-ONLY`, atau hidden `householdId` Alpha yang muncul pada HTML Beta, serta memverifikasi `resolveScopedCreateInvitationState` dan `resolveScopedRevokeInvitationState` menolak pemakaian ulang state lintas-household.
- **Isolasi dua sesi client & query pasca-switching terhadap Supabase live** ([`tests/integration/phase2e-multi-household-context.integration.test.ts`](../tests/integration/phase2e-multi-household-context.integration.test.ts), `5/5` lulus): memverifikasi perpindahan preferensi di client sesi kedua tidak mengubah otorisasi `Admin` pada client sesi pertama, serta query dan direktori Beta tidak membawa data maupun privilege Alpha.
- **Isolasi respons HTTP produksi `next start`** (`16/16` HTTP probes lulus): memastikan `GET /h/[alpha]`, `GET /h/[alpha]/members`, `GET /h/[beta]`, `GET /h/[beta]/members`, penolakan foreign/ex-member (`307`), global `/account/profile`, dan `GET /dashboard` (tanpa mengubah `updated_at`) berjalan benar di server produksi.

### B. Aspek yang Tetap Membutuhkan Eksekusi Browser Nyata
Hal-hal berikut **tidak** dapat dibuktikan oleh unit test atau HTTP probes, dan wajib dikonfirmasi melalui pengujian browser nyata (Bagian 4):
1. Rekonsiliasi DOM hidup di Chrome/Edge/Firefox saat React 19 melakukan *Action Transition* soft-navigation.
2. Keberlangsungan objek JS `window` (konfirmasi tidak terjadi *full page reload*) dan lalu lintas `POST` (`Next-Action` / RSC Flight) pada panel DevTools Network.
3. Tampilan visual *frame-by-frame* sebelum respons request baru selesai (*in-flight transition*).
4. Koeksistensi dua tab browser nyata yang berbagi cookie jar yang sama ketika Tab 2 mengubah preferensi `active_household_id`.

---

## 3. Audit Teknis 7 Aspek pada Kode Produksi Aktual

1. **React component state**
   - [`src/app/(dashboard)/h/[householdId]/layout.tsx`](../src/app/(dashboard)/h/%5BhouseholdId%5D/layout.tsx#L52-L162) mengikat `key` berbasis `currentHousehold.id` pada desktop `<HouseholdSwitcher>`, mobile `<HouseholdSwitcher>`, sidebar `<HouseholdNavLinks>`, bottom `<HouseholdNavLinks>`, dan **`<main key={currentHousehold.id}>`**.
   - [`src/app/(dashboard)/h/[householdId]/members/page.tsx`](../src/app/(dashboard)/h/%5BhouseholdId%5D/members/page.tsx#L175-L255) mengikat `key={context.household.id}` pada `<CreateInvitationForm>` dan `key={`${context.household.id}:${inv.id}`}` pada `<RevokeInvitationButton>`.
   - Ketika segmen `[householdId]` berubah, seluruh subtree Fiber di dalam `<main>` di-unmount dan subtree baru di-mount bersih untuk household tujuan.

2. **Query cache**
   - Tidak ada pustaka client query cache (SWR, React Query, Redux, Zustand, ataupun store household di memori module).
   - Tidak ada `unstable_cache` di server; seluruh pembacaan menggunakan `createServerSupabaseClient()` (`cookies()`) yang tunduk kepada RLS PostgreSQL.
   - `next.config.ts` mempertahankan default Next.js 15 (`staleTimes.dynamic = 0`), dan `switchHouseholdAction` ([`src/features/households/actions.ts`](../src/features/households/actions.ts)) memanggil `revalidatePath(buildHouseholdPath(result.householdId), "layout")`, `revalidatePath("/onboarding")`, dan `revalidatePath("/dashboard")`.

3. **Server Component payload (RSC Flight)**
   - `switchHouseholdAction` mengeksekusi `redirect(result.destinationPath)`, sehingga Next.js 15 mengirimkan payload RSC Flight baru untuk `HouseholdLayout` dan `HouseholdMembersPage` household tujuan.
   - Saat berpindah ke Beta (`member`), [`invitation-queries.ts`](../src/features/households/invitation-queries.ts#L91-L99) melewati query `household_invitations` sepenuhnya (`invitations = []`), `rpcGetHouseholdMemberDirectory` melakukan masking di SQL, dan `shell.activeHouseholds` hanya memuat metadata switcher (`householdId`, `name`, `timezone`, `role`, `joinedAt`) — tanpa alamat, deskripsi, kontak, maupun riwayat undangan Alpha.

4. **Router navigation**
   - [`HouseholdSwitcher`](../src/features/households/components/household-switcher.tsx#L168-L205) menggunakan `<form action={switchHouseholdAction}>`. Saat sudah terhidrasi di browser, React 19 mengirim request `POST` dengan header `Next-Action` di dalam *Action Transition*, dan Next.js App Router menerapkan hasil `redirect()` sebagai soft-navigation sisi client (`history.pushState`) tanpa me-reload dokumen penuh.
   - Navigasi antar-halaman di dalam household pada [`HouseholdNavLinks`](../src/features/households/components/household-nav-links.tsx#L49-L104) menggunakan `<Link>` soft-navigation.

5. **Invitation form state**
   - Isolasi berlapis ganda: (a) unmount/remount React melalui `key={context.household.id}` pada `<main>` dan `<CreateInvitationForm>`, dan (b) `resolveScopedCreateInvitationState(state, householdId)` pada [`invitation-errors.ts`](../src/features/households/invitation-errors.ts) yang membuang `message`, `fieldErrors`, serta kredensial sekali-tampil `revealedInvitation` (`rawCode`, `inviteLink`) apabila `state.householdId !== householdId`, ditambah pembersihan timer salin clipboard pada `useEffect([householdId])` di [`create-invitation-form.tsx`](../src/features/households/components/create-invitation-form.tsx).

6. **Loading dan error state**
   - [`src/app/(dashboard)/h/[householdId]/loading.tsx`](../src/app/(dashboard)/h/%5BhouseholdId%5D/loading.tsx) dan [`members/loading.tsx`](../src/app/(dashboard)/h/%5BhouseholdId%5D/members/loading.tsx) hanya merender `<Skeleton>` statis (tanpa teks atau ID household) dan berada di bawah boundary otorisasi `HouseholdLayout`.
   - [`src/app/(dashboard)/h/[householdId]/error.tsx`](../src/app/(dashboard)/h/%5BhouseholdId%5D/error.tsx) dan [`members/error.tsx`](../src/app/(dashboard)/h/%5BhouseholdId%5D/members/error.tsx) menyembunyikan detail error internal dan menautkan tombol pemulihan ke `/onboarding?mode=switch` (`stayOnPage = true`, bebas redirect loop).

7. **Data yang dirender sebelum request baru selesai (*In-Flight Transition*)**
   - Selama request `POST` `switchHouseholdAction` masih berjalan, React 19 mempertahankan tampilan UI yang sudah ter-commit (Alpha) secara utuh hingga seluruh pohon RSC Beta selesai diterima dan di-commit secara atomik — sehingga tidak muncul tampilan campuran setengah-Alpha/setengah-Beta. Dropdown switcher ditutup lewat `useEffect([pathname, currentHousehold.id])` (`household-switcher.tsx:42-44`).
   - **Observasi UX Minor (Non-Keamanan):** Tombol `<button type="submit">` pada item switcher di `household-switcher.tsx:179-205` belum memakai `useFormStatus()` untuk menonaktifkan tombol atau menampilkan spinner *pending* selama request `POST` berlangsung. Pada jaringan lambat, halaman asal masih terlihat sesaat tanpa indikator sibuk pada item switcher. Hal ini aman secara isolasi data dan tidak diubah pada sesi ini sesuai batasan read-only kecuali ditemukan bug nyata.

---

## 4. Protokol Pengujian Manual Berulang di Browser Nyata (10 Langkah)

Gunakan langkah berikut pada Chrome, Edge, atau Firefox untuk menyelesaikan verifikasi interaktif akhir (estimasi ±3 menit, **tanpa** menekan tombol `"Buat Undangan"` atau `"Cabut"` agar database tetap *read-only*).

### Persiapan
1. Jalankan build produksi yang sudah terverifikasi (atau langsung start):
   ```powershell
   npm.cmd run start -- -p 3128
   ```
2. Data uji eksisting di staging `rmczgjbaeozflinrbgrk`:
   - **Akun uji:** `sec-admin-kos1@kosmate.test` (kata sandi fixture lokal tercatat di [`supabase/seed.sql`](../supabase/seed.sql#L18)).
   - **Alpha (`Admin Aktif`):** `Kos Alpha 2E 1798361174387-28d86d`  
     URL: `http://localhost:3128/h/edb18bb2-074a-4da6-83bd-85d045aa83ea/members`  
     ID: `edb18bb2-074a-4da6-83bd-85d045aa83ea` · Alamat: `Jl. Alpha Unik 2E` · Timezone: `Asia/Jakarta` · 1 anggota aktif · 3 riwayat undangan.
   - **Beta (`Anggota Aktif`):** `Kos Beta 2E 1798361174387-898182`  
     URL: `http://localhost:3128/h/74f2b38d-4ce2-4736-8147-00d39531a69f/members`  
     ID: `74f2b38d-4ce2-4736-8147-00d39531a69f` · Alamat: `Jl. Beta Unik 2E` · Timezone: `Asia/Makassar` · 2 anggota aktif (`Eka Admin Kos 2`, `Ani Admin Kos 1`).
   - **ProbeAlpha (`Admin Aktif`, untuk uji switch Admin-ke-Admin):** `ProbeAlpha 1798361365228-d24d50`  
     URL: `http://localhost:3128/h/2920f98e-84a5-4fd2-b67a-5239efc95c0d/members`  
     ID: `2920f98e-84a5-4fd2-b67a-5239efc95c0d` · 0 undangan.

### Checklist Eksekusi 10 Langkah

| Langkah | Aksi Manual & Perintah DevTools | Hasil yang Diharapkan | Status Manual |
| :---: | --- | --- | :---: |
| **1** | Buka `http://localhost:3128/login?next=%2Fh%2Fedb18bb2-074a-4da6-83bd-85d045aa83ea%2Fmembers` dan login sebagai `sec-admin-kos1@kosmate.test`. | Masuk dan dialihkan ke `/h/edb18bb2-074a-4da6-83bd-85d045aa83ea/members`. | `[ ]` Pending |
| **2** | Buka DevTools (**Network** -> aktifkan *Preserve log*, **Console**). Pastikan URL adalah `/h/edb18bb2-074a-4da6-83bd-85d045aa83ea/members`. | Halaman Alpha Members termuat dengan status `200`. | `[ ]` Pending |
| **3** | Verifikasi data Alpha tampil (`Admin Aktif`, `Direktori Anggota (1 aktif)`, `Buat Undangan Baru`, `Riwayat Undangan (3)`). Di Console jalankan `window.__kosmateSoftNavProbe = "alive-1"`. Ketik `"draft-alpha@example.com"` pada `#invite-email` dan ubah `#invite-role` ke `admin` (**jangan submit**). | Marker tersimpan, form berisi draft lokal tanpa request tulis ke DB. | `[ ]` Pending |
| **4** | Klik tombol `HouseholdSwitcher` di sidebar (`Ganti kelompok kos`), lalu klik **`Kos Beta 2E 1798361174387-898182`**. Amati panel Network dan UI saat transisi berlangsung. | Muncul request `POST` (`Next-Action`) tanpa reload dokumen penuh; tampilan tetap utuh (tidak setengah-render) hingga Beta selesai di-commit. | `[ ]` Pending |
| **5** | Pada `/h/74f2b38d-4ce2-4736-8147-00d39531a69f/members`, jalankan di Console: `window.__kosmateSoftNavProbe`. Periksa tampilan Beta. | Output `"alive-1"` (soft-navigation terkonfirmasi). Tampil `Anggota Aktif`, `Direktori Anggota (2 aktif)`, dan *"Pengelolaan undangan khusus Admin"*. | `[ ]` Pending |
| **6** | Jalankan di Console: `const t = document.querySelector('main').innerText; ({ hasAlpha: t.includes('Kos Alpha 2E 1798361174387-28d86d'), hasAlphaAddr: t.includes('Jl. Alpha Unik 2E'), hasInviteForm: t.includes('Buat Undangan Baru'), hasDraft: t.includes('draft-alpha@example.com'), alphaHidden: !!document.querySelector('input[value="edb18bb2-074a-4da6-83bd-85d045aa83ea"]') })`. | Seluruh properti bernilai **`false`**. | `[ ]` Pending |
| **7** | Gunakan `HouseholdSwitcher` untuk kembali ke Alpha (`Kos Alpha 2E 1798361174387-28d86d`). Periksa `window.__kosmateSoftNavProbe`, `#invite-email.value`, dan `#invite-role.value`. | Marker masih `"alive-1"`, `#invite-email.value === ""`, `#invite-role.value === "member"` (draft lama ter-reset total). | `[ ]` Pending |
| **8** | Ulangi switch `Alpha -> Beta -> Alpha`, lalu uji **Admin-ke-Admin**: isi `#invite-email` dengan `"admin2admin@example.com"` dan `#invite-role = "admin"` di Alpha, lalu switch ke **`ProbeAlpha 1798361365228-d24d50`** (`2920f98e-...`). Uji juga klik `Ringkasan Kos` <-> `Anggota & Undangan`. | Di `ProbeAlpha`: `#invite-email.value === ""`, `#invite-role.value === "member"`, `document.querySelector('input[name="householdId"]').value === "2920f98e-84a5-4fd2-b67a-5239efc95c0d"`, dan tampil `Riwayat Undangan (0)` (*"Belum ada undangan"*). | `[ ]` Pending |
| **9** | Biarkan **Tab 1** terbuka pada Alpha Members (`edb18bb2-...`, `Admin Aktif`). Buka **Tab 2** pada Alpha Members, lalu gunakan `HouseholdSwitcher` di Tab 2 untuk berpindah ke Beta (`74f2b38d-...`, `Anggota Aktif`). | Tab 2 berpindah ke `/h/74f2b38d-.../members` dengan badge `Anggota Aktif` dan memperbarui `active_household_id` server ke Beta. | `[ ]` Pending |
| **10** | Kembali ke **Tab 1**: periksa URL, klik `Ringkasan Kos` -> `Anggota & Undangan`, lalu tekan **Reload (`F5`)**. Cek ulang Tab 2. | Tab 1 tetap di `/h/edb18bb2-.../members` dengan hak `Admin Aktif` (`Buat Undangan Baru`, `Riwayat Undangan (3)`). Tab 2 tetap di `/h/74f2b38d-.../members` sebagai `Anggota Aktif`. | `[ ]` Pending |

Setelah selesai, hentikan server lokal dengan `Ctrl+C` (dan bila ingin mengembalikan preferensi `active_household_id` akun uji, cukup klik kembali household awal di switcher).

---

## 5. Temuan dan Risiko yang Masih Tersisa

1. **Verifikasi Interaktif Browser Nyata (`PENDING MANUAL / BROWSER PANE RUN`):** Karena tidak ada jendela browser IDE aktif dan tidak ada dependency E2E headless di `package.json`, verifikasi langkah 1–10 pada engine browser nyata menunggu dijalankan manual mengikuti Bagian 4 (atau setelah panel browser IDE dibuka).
2. **UX Transisi In-Flight pada `HouseholdSwitcher` (`LOW / UX ONLY`, bukan celah keamanan):** Item tombol `<button type="submit">` pada dropdown `HouseholdSwitcher` belum menampilkan indikator *pending* (`useFormStatus()`) selama request `POST` berlangsung di jaringan lambat.
3. **Risiko Pre-Existing Non-Blocker:** `auth_leaked_password_protection` pada Dashboard Supabase Auth dan ketiadaan distributed rate-limiter eksternal (Redis/Upstash) pada MVP (terdokumentasi pada [`SECURITY_REVIEW.md`](./SECURITY_REVIEW.md)).

---

**Pengerjaan berhenti di sini.** Tidak ada kode aplikasi, dependency, konfigurasi keamanan, maupun migrasi database yang diubah, dan Phase 3 belum dimulai.
