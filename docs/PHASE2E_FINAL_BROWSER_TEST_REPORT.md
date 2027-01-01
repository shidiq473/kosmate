# KosMate — Phase 2E Final Browser Test Report
## Multi-Household URL Context (Manual Browser Verification)

**Tanggal:** 29 Desember 2026  
**Target Aplikasi:** `http://localhost:3128` (`Next.js 15.5.31` production build, `next start -p 3128`)  
**Target Proyek Supabase:** `kosmate` (`rmczgjbaeozflinrbgrk`, read-only selama pengujian)  
**Status Akhir:** **`PASS`** *(Seluruh 8 test case kritis dijalankan langsung di Browser Antigravity nyata dengan nol kebocoran data maupun state lintas-household; dua keterbatasan minor non-keamanan dicatat transparan pada Bagian 9 dan 12)*

---

## 1. Environment dan Browser yang Digunakan

- **Browser:** Panel Browser bawaan Antigravity (mesin Chromium terintegrasi, mendukung multi-tab nyata).
- **Server Aplikasi:** Build produksi bersih `Next.js 15.5.31` (`npm.cmd run build` setelah pembersihan folder cache `.next` lama yang sempat menimbulkan HTTP `500` `./vendor-chunks/@supabase.js`), dijalankan melalui `npm.cmd run start -- -p 3128` pada `http://localhost:3128`.
- **Database & Konfigurasi:** Proyek Supabase staging `rmczgjbaeozflinrbgrk` — tidak ada perubahan kode aplikasi, dependency, konfigurasi, RLS, grants, policies, trigger, maupun migrasi `00001`–`00010`.
- **Mode Autentikasi:** Pengguna memasukkan kata sandi secara langsung di panel Browser Antigravity untuk akun uji `sec-admin-kos1@kosmate.test`. Tidak ada password, token, atau cookie yang dicatat dalam laporan ini.

---

## 2. Konfirmasi Eksekusi Browser Nyata

**YA — pengujian ini benar-benar dijalankan pada mesin browser nyata** di `http://localhost:3128` (bukan simulasi Vitest, bukan `react-dom/server`, dan bukan HTTP probes). Seluruh perpindahan `HouseholdSwitcher`, pengetikan draft form undangan, pengujian dua tab browser simultan, akses URL langsung, dan *hard reload* dijalankan di dalam tab browser aktif yang sudah login.

*(Catatan transparansi awal: sebelum `.next` dibangun ulang secara bersih, percobaan pertama ke `/login` sempat mengembalikan HTTP `500` karena cache `.next` basi berisi referensi dev `./vendor-chunks/@supabase.js`. Setelah folder `.next` dihapus dan `npm.cmd run build` dijalankan ulang, server produksi berjalan normal HTTP `200` tanpa perubahan kode sumber.)*

---

## 3. Daftar Akun dan Household Pengujian (Tanpa Password)

| Entitas | Identitas / ID | Role untuk Akun Uji | Catatan Data Pembeda (Read-Only) |
| --- | --- | :---: | --- |
| **Akun Uji** | `sec-admin-kos1@kosmate.test` (`Ani Admin Kos 1`) | — | Login dilakukan manual di browser; nol undangan dibuat/dicabut |
| **Alpha** | `Kos Alpha 2E 1798361174387-28d86d` (`edb18bb2-074a-4da6-83bd-85d045aa83ea`) | `Admin Aktif` | `Jl. Alpha Unik 2E`, `Asia/Jakarta`, `1` anggota aktif (`Ani Admin Kos 1`), catatan `1 riwayat mantan penghuni nonaktif`, `3` riwayat undangan (`KM-UQ••-••••-••KL`, `KM-37••-••••-••W5`, `KM-77••-••••-••N9`) |
| **Beta** | `Kos Beta 2E 1798361174387-898182` (`74f2b38d-4ce2-4736-8147-00d39531a69f`) | `Anggota Aktif` | `Jl. Beta Unik 2E`, `Asia/Makassar`, `2` anggota aktif (`Eka Admin Kos 2` sebagai `Admin`, `Ani Admin Kos 1` sebagai `Anggota`), tampilan member-only (*"Pengelolaan undangan khusus Admin"*) |
| **ProbeAlpha** | `ProbeAlpha 1798361365228-d24d50` (`2920f98e-84a5-4fd2-b67a-5239efc95c0d`) | `Admin Aktif` | `1` anggota aktif (`Ani Admin Kos 1`), `0` riwayat undangan (*"Belum ada undangan"*) — dipakai untuk uji isolasi form **Admin-ke-Admin** |
| **Foreign (`ProbeGamma`)** | `ProbeGamma 1798361365228-d24d50` (`2470576d-2a9d-4493-946d-f313299c9835`) | *Bukan anggota* | Dipakai untuk uji penolakan akses URL langsung |

---

## 4. Hasil Setiap Test Case (TC-1 s.d. TC-8)

### TC-1 — Initial Household Context (Alpha Members)
- **Test Case ID:** `TC-1`
- **Status:** **`PASS`**
- **URL sebelum pengujian:** `http://localhost:3128/h/edb18bb2-074a-4da6-83bd-85d045aa83ea/members`
- **URL setelah pengujian:** `http://localhost:3128/h/edb18bb2-074a-4da6-83bd-85d045aa83ea/members`
- **Household seharusnya tampil:** `Kos Alpha 2E 1798361174387-28d86d` (`Admin Aktif`)
- **Household benar-benar tampil:** `Kos Alpha 2E 1798361174387-28d86d` — switcher menunjukkan Alpha (`Admin`, `Asia/Jakarta`), badge `Admin Aktif`, `Direktori Anggota (1 aktif)` (`Ani Admin Kos 1`), catatan `1 riwayat mantan penghuni nonaktif`, form `Buat Undangan Baru`, dan `Riwayat Undangan (3)` (`KM-UQ••-••••-••KL`, `KM-37••-••••-••W5`, `KM-77••-••••-••N9`).
- **Soft-navigation terjadi:** Tidak berlaku (halaman awal setelah login).
- **Full page reload terjadi:** Tidak berlaku.
- **Data lama ditemukan:** Tidak ada (nol `Eka Admin Kos 2`, nol Beta, nol `Anggota Aktif`).
- **Console error / network error:** Tidak ada.
- **Screenshot:** Lihat catatan Bagian 10 (host hanya melampirkan screenshot akhir `final_step_38.png`).

### TC-2 — Alpha to Beta Soft Navigation (`HouseholdSwitcher`)
- **Test Case ID:** `TC-2`
- **Status:** **`PASS`**
- **URL sebelum pengujian:** `http://localhost:3128/h/edb18bb2-074a-4da6-83bd-85d045aa83ea/members`
- **URL setelah pengujian:** `http://localhost:3128/h/74f2b38d-4ce2-4736-8147-00d39531a69f/members`
- **Household seharusnya tampil:** `Kos Beta 2E 1798361174387-898182` (`Anggota Aktif`)
- **Household benar-benar tampil:** `Kos Beta 2E 1798361174387-898182` — switcher berubah ke Beta, badge `Anggota Aktif`, `Direktori Anggota (2 aktif)` (`Eka Admin Kos 2` sebagai `Admin`, `Ani Admin Kos 1` sebagai `Anggota`), dan pemberitahuan *"Pengelolaan undangan khusus Admin"*.
- **Soft-navigation terjadi:** **Ya** — trafik jaringan browser menampilkan request `POST` (`303`) pada endpoint Server Action diikuti request `GET ...?_rsc=...` untuk payload komponen tujuan, tanpa request HTML `document` baru.
- **Full page reload terjadi:** **Tidak**.
- **Data lama ditemukan:** Tidak ada (nol nama Alpha, `Admin Aktif`, `Buat Undangan Baru`, `Riwayat Undangan`, kode `KM-*`, maupun catatan mantan penghuni nonaktif Alpha baik selama maupun setelah transisi).
- **Console error / network error:** Nol console error. Pada log jaringan tercatat pembatalan `net::ERR_ABORTED` terhadap fetch redirect `POST 303` (perilaku normal Chromium/Next.js saat perpindahan App Router Server Action; navigasi tuntas bersih).
- **Screenshot:** Tercantum pada Bagian 10 (`final_step_38.png` menampilkan state akhir Beta Members yang identik).

### TC-3 — Repeated Switching (`Alpha → Beta → Alpha → Beta → Alpha`)
- **Test Case ID:** `TC-3`
- **Status:** **`PASS`**
- **URL sebelum pengujian:** `http://localhost:3128/h/edb18bb2-074a-4da6-83bd-85d045aa83ea/members`
- **URL setelah pengujian:** `http://localhost:3128/h/edb18bb2-074a-4da6-83bd-85d045aa83ea/members` (setelah melalui Beta → Alpha → Beta → Alpha)
- **Household seharusnya tampil:** Bergantian tepat `Beta → Alpha → Beta → Alpha`
- **Household benar-benar tampil:** Seluruh 4 transisi memperbarui URL, label aktif `HouseholdSwitcher`, badge role (`Anggota Aktif` vs `Admin Aktif`), `Direktori Anggota` (`2 aktif` vs `1 aktif`), dan bagian undangan tanpa banner error atau *stuck loading*.
- **Soft-navigation terjadi:** **Ya** (seluruh perpindahan memakai `POST` `303` + fetch `?_rsc=`).
- **Full page reload terjadi:** **Tidak**.
- **Data lama ditemukan:** Tidak ada (`0` kebocoran di keempat langkah).
- **Console error / network error:** Nol console error; hanya pembatalan normal `net::ERR_ABORTED` pada `POST` redirect dan prefetch `?_rsc=`.
- **Screenshot:** Lihat Bagian 10.

### TC-4 — Invitation Form Isolation (Tanpa Submit)
- **Test Case ID:** `TC-4`
- **Status:** **`PASS`**
- **URL sebelum pengujian:** `http://localhost:3128/h/edb18bb2-074a-4da6-83bd-85d045aa83ea/members`
- **URL setelah pengujian:** `http://localhost:3128/h/edb18bb2-074a-4da6-83bd-85d045aa83ea/members` (setelah menguji Beta dan `ProbeAlpha`)
- **Household seharusnya tampil:**
  1. Draft Alpha (`temp-alpha-isolation@example.com`, `admin`, `24 jam`) tidak muncul di Beta dan ter-reset ketika kembali ke Alpha.
  2. Draft Alpha (`temp-admin2admin@example.com`, `admin`) tidak terbawa ke `ProbeAlpha` (sama-sama `Admin Aktif`).
- **Household benar-benar tampil:**
  - Di Beta: `emailInputCount = 0`, tidak ada heading form undangan, tidak ada `temp-alpha-isolation@example.com`, hanya pesan *"Pengelolaan undangan khusus Admin"*.
  - Kembali ke Alpha: `#invite-email` kembali `""`, `#invite-role` kembali `"member"`, `#invite-expiry` kembali `"168"` (`7 hari`), `Riwayat Undangan` tetap `(3)`.
  - Berpindah dari Alpha (berisi draft `temp-admin2admin@example.com`, `admin`) ke `ProbeAlpha`: `#invite-email` kosong `""`, `#invite-role` kembali `"member"`, `#invite-expiry` kembali `"168"`, `Direktori Anggota (1 aktif)`, `Riwayat Undangan (0)` (*"Belum ada undangan"*), nol data Alpha.
- **Soft-navigation terjadi:** **Ya**.
- **Full page reload terjadi:** **Tidak**.
- **Data lama ditemukan:** Tidak ada.
- **Console error / network error:** Nol console error; hanya `net::ERR_ABORTED` normal pada redirect `POST` / prefetch.
- **Verifikasi DB read-only pasca-uji:** `alpha_inv_count = 3`, `beta_inv_count = 1`, `probe_alpha_inv_count = 0` (nol undangan baru dibuat).

### TC-5 — Two Browser Tabs (`Tab A` & `Tab B`)
- **Test Case ID:** `TC-5`
- **Status:** **`PASS`**
- **URL sebelum pengujian:** `Tab A` di Alpha (`/h/edb18bb2-.../members`), `Tab B` di Beta (`/h/74f2b38d-.../members`)
- **URL setelah pengujian:** `Tab A` di Beta (`/h/74f2b38d-4ce2-4736-8147-00d39531a69f/members`, `Anggota Aktif`), `Tab B` di Alpha (`/h/edb18bb2-074a-4da6-83bd-85d045aa83ea/members`, `Admin Aktif`)
- **Household seharusnya tampil:** Kedua tab independen sesuai URL masing-masing meskipun preferensi navigasi berubah.
- **Household benar-benar tampil:**
  - Saat `Tab A` berpindah ke Beta, `Tab B` tetap menampilkan Beta (`Anggota Aktif`).
  - Saat `Tab B` berpindah ke Alpha (`active_household_id` server berubah ke Alpha), `Tab A` **tetap** pada URL Beta (`Anggota Aktif`, nol data Alpha).
  - Navigasi `Ringkasan Kos` ↔ `Anggota & Undangan` pada `Tab A` menampilkan alamat `Jl. Beta Unik 2E` (nol `Jl. Alpha Unik 2E`) dan tetap `Anggota Aktif`, sedangkan pada `Tab B` menampilkan `Jl. Alpha Unik 2E` (nol `Jl. Beta Unik 2E`) dan tetap `Admin Aktif`.
- **Soft-navigation terjadi:** **Ya** (perpindahan switcher dan tautan `Ringkasan Kos` ↔ `Anggota`).
- **Full page reload terjadi:** Hanya pembukaan awal `Tab B`.
- **Data lama ditemukan:** Tidak ada.
- **Console error / network error:** Nol console error; hanya `net::ERR_ABORTED` normal pada prefetch `?_rsc=` yang dibatalkan.

### TC-6 — Direct URL Access
- **Test Case ID:** `TC-6`
- **Status:** **`PASS`** *(sub-kasus ex-member tidak berlaku untuk akun `sec-admin-kos1@kosmate.test` karena akun ini tidak memiliki membership `inactive`)*
- **URL sebelum pengujian:** `http://localhost:3128/h/74f2b38d-4ce2-4736-8147-00d39531a69f/members`
- **URL setelah pengujian:** `http://localhost:3128/onboarding?error=household_access_denied`
- **Household seharusnya tampil:**
  1. URL aktif Alpha (`/h/edb18bb2-...`) & Beta (`/h/74f2b38d-...`) -> HTTP `200`, data sesuai URL.
  2. URL foreign `ProbeGamma` (`/h/2470576d-.../members`) -> ditolak ke `/onboarding?error=household_access_denied`.
  3. URL UUID tidak valid (`/h/bukan-uuid-valid/members`) -> ditolak aman ke `/onboarding?error=household_access_denied`.
- **Household benar-benar tampil:** Seluruh skenario sesuai ekspektasi — Alpha menampilkan `Jl. Alpha Unik 2E`, Beta menampilkan `Jl. Beta Unik 2E`, sedangkan foreign `ProbeGamma` dan UUID invalid menampilkan *"Akses kelompok tidak valid"* di `/onboarding?error=household_access_denied` tanpa data `ProbeGamma`, tanpa error server, dan tanpa redirect loop.
- **Soft-navigation terjadi:** Tidak (navigasi URL langsung browser).
- **Full page reload terjadi:** Ya (sesuai skenario direct URL).
- **Data lama ditemukan:** Tidak ada.
- **Console error / network error:** Nol console error; hanya `net::ERR_ABORTED` normal pada prefetch `?_rsc=`.

### TC-7 — Browser Console & DOM Inspection
- **Test Case ID:** `TC-7`
- **Status:** **`PASS`** *(dengan keterbatasan toolset dicatat transparan)*
- **URL sebelum / setelah:** Seluruh rute pada `TC-1`–`TC-8`
- **Hasil pemeriksaan:**
  - **Tersedia & diverifikasi langsung:** DOM `innerText()`, ARIA snapshot, nilai input/select (`#invite-email`, `#invite-role`, `#invite-expiry`), jumlah elemen, URL aktual, status HTTP, log console error browser, log request gagal, serta daftar request jaringan browser (`POST 303` + `GET ...?_rsc=...`).
  - **Keterbatasan toolset:** Evaluasi JavaScript bebas pada halaman (`window.__kosmateSoftNavProbe`) tidak tersedia pada lingkungan browser terintegrasi ini, sehingga bukti soft-navigation didasarkan pada absennya request `document` baru dan munculnya request RSC Flight (`POST` + `?_rsc=`) pada log jaringan browser.
- **Console error / network error:** Nol console error pada seluruh rute terautentikasi (`TC-1`–`TC-8`).

### TC-8 — Final Regression
- **Test Case ID:** `TC-8`
- **Status:** **`PASS`**
- **URL sebelum pengujian:** `http://localhost:3128/onboarding?error=household_access_denied`
- **URL setelah pengujian:** `http://localhost:3128/h/74f2b38d-4ce2-4736-8147-00d39531a69f/members`
- **Hasil pemeriksaan:**
  1. Hard reload Alpha Members (`/h/edb18bb2-.../members`) -> HTTP `200`, `Kos Alpha 2E 1798361174387-28d86d`, `Admin Aktif`, `Direktori Anggota (1 aktif)`, `Riwayat Undangan (3)`, nol data Beta.
  2. Hard reload Beta Members (`/h/74f2b38d-.../members`) -> HTTP `200`, `Kos Beta 2E 1798361174387-898182`, `Anggota Aktif`, `Direktori Anggota (2 aktif)`, *"Pengelolaan undangan khusus Admin"*, nol data Alpha.
  3. `/account/profile` -> HTTP `200`, menampilkan halaman global `Profil & Privasi` (`Pengaturan Akun Global`, `Identitas Akun`, `Kontak & Pengaturan Privasi`) dengan jumlah `HouseholdSwitcher = 0` dan nol data spesifik household.
  4. Kembali ke Alpha dan Beta -> keduanya konsisten tanpa kebocoran konteks.
- **Full page reload terjadi:** Ya (diuji eksplisit).
- **Data lama ditemukan:** Tidak ada.
- **Console error / network error:** Nol console error.

---

## 5. Bukti Soft-Navigation

- Perpindahan melalui `HouseholdSwitcher` pada `TC-2`, `TC-3`, `TC-4`, dan `TC-5` selalu terekam sebagai request `POST` (`303`) Server Action diikuti request `GET ...?_rsc=...` untuk payload Server Component tujuan, **tanpa** memuat ulang dokumen HTML penuh (`document`).
- Penolakan evaluasi JS bebas (`window.__kosmateSoftNavProbe`) merupakan keterbatasan sandbox browser bawaan Antigravity, namun bukti lalu lintas jaringan RSC Flight dan ketiadaan reload dokumen sudah mengonfirmasi terjadinya soft-navigation secara faktual.

---

## 6. Bukti Isolasi Alpha dan Beta

- Alpha (`Admin Aktif`, `1 aktif`, `3` riwayat undangan, catatan mantan penghuni nonaktif, `Jl. Alpha Unik 2E`) dan Beta (`Anggota Aktif`, `2 aktif` termasuk `Eka Admin Kos 2`, *"Pengelolaan undangan khusus Admin"*, `Jl. Beta Unik 2E`) tidak pernah saling mencampur nama, alamat, role, daftar anggota, maupun daftar/form undangan di sepanjang 4 kali perpindahan berulang (`TC-3`), navigasi 2 tab (`TC-5`), maupun *hard reload* (`TC-8`).
- `ProbeGamma` (`2470576d-...`) dan UUID invalid ditolak ke `/onboarding?error=household_access_denied` tanpa menampilkan data apa pun (`TC-6`).
- Verifikasi database read-only pasca-pengujian mengonfirmasi `alpha_inv_count = 3`, `beta_inv_count = 1`, `probe_alpha_inv_count = 0` (nol mutasi data undangan).

---

## 7. Hasil Pengujian Dua Tab

`Tab A` dan `Tab B` mempertahankan URL dan hak akses masing-masing secara independen meskipun preferensi `active_household_id` pada server berubah saat `Tab B` berpindah ke Alpha (`Tab A` tetap di Beta dengan badge `Anggota Aktif` dan `Jl. Beta Unik 2E`; `Tab B` tetap di Alpha dengan badge `Admin Aktif` dan `Jl. Alpha Unik 2E`).

---

## 8. Hasil Pemeriksaan Invitation Form

- Pengisian draft sementara di Alpha (`temp-alpha-isolation@example.com`, `admin`, `24 jam`) tidak muncul di Beta dan ter-reset bersih ke default (`""`, `member`, `168`) saat kembali ke Alpha.
- Pada perpindahan **Admin-ke-Admin** (`Alpha → ProbeAlpha`), draft `temp-admin2admin@example.com` + `admin` tidak terbawa ke `ProbeAlpha` — seluruh field ter-reset bersih dan `Riwayat Undangan (0)` (*"Belum ada undangan"*) tampil akurat.
- Tidak ada undangan yang terkirim atau tercatat di database.

---

## 9. Console dan Network Findings

- **Console Error:** **`0`** pada seluruh rute terautentikasi (`TC-1`–`TC-8`).
- **Network Note (Normal Chromium/Next.js):** Request `POST` (`303`) Server Action dan prefetch tautan `?_rsc=` yang dibatalkan saat berpindah rute tercatat `net::ERR_ABORTED` di log jaringan — merupakan perilaku normal pembatalan/redirect fetch pada Next.js App Router dan tidak menghalangi render halaman tujuan.
- **Keterbatasan `TC-6` (Ex-member):** Akun `sec-admin-kos1@kosmate.test` tidak memiliki membership `inactive`; skenario ex-member telah teruji secara terpisah pada akun `sec-exmember-kos1@kosmate.test` (`Dodi`) di integration test live Supabase (`phase2e`) dan HTTP probes produksi (`307`).
- **Keterbatasan `TC-7` (JS Eval):** Eksekusi skrip bebas di DevTools Console tidak didukung oleh toolset browser bawaan.

---

## 10. Screenshot / Evidence yang Tersedia

Screenshot terverifikasi host (bebas password, token, atau cookie):
- [`final_step_38.png`](file:///C:/Users/Acer/.gemini/antigravity/brain/171f4d58-c456-476d-9721-bd22a9fe393d/browser_evidence/6694e282-65a7-4109-9630-3610956d3588/final_step_38.png) — Tampilan akhir halaman Beta Members (`Kos Beta 2E 1798361174387-898182`) di Browser Antigravity: switcher mobile menampilkan Beta (`K1`), badge **`Anggota Aktif`**, `Direktori Anggota (2 aktif)` (`Eka Admin Kos 2` — `Admin`, kontak `Privat` / `Tidak ditampilkan`; `Ani Admin Kos 1` — `Anggota`, `(Anda)`), kartu **`Pengelolaan undangan khusus Admin`**, serta navigasi bawah mobile (`Ringkasan`, `Anggota`, `Kelompok`, `Profil`). Nol data Alpha yang bocor.

*(Screenshot pada langkah login tidak disimpan/dilampirkan karena merupakan halaman sensitif.)*

---

## 11. Temuan Baru

- **Build Cache Stale Pra-Uji (Non-Kode, Operasional):** Sebelum pengujian dimulai, direktori `.next` lokal yang tersisa dari sesi sebelumnya menyebabkan HTTP `500` (`Cannot find module './vendor-chunks/@supabase.js'`). Diselesaikan dengan menghapus `.next` dan menjalankan ulang `npm.cmd run build` tanpa mengubah kode sumber apa pun.
- **Tidak ditemukan bug keamanan, kebocoran data, maupun kebocoran state komponen** pada seluruh skenario `TC-1`–`TC-8`.

---

## 12. Risiko Tersisa

1. **Indikator *Pending* pada `HouseholdSwitcher` (UX Minor, Non-Keamanan):** Item tombol `<button type="submit">` pada dropdown `HouseholdSwitcher` belum menampilkan status *pending* (`useFormStatus()`) selama transisi `POST` berlangsung pada jaringan lambat.
2. **Evaluasi `window.__kosmateSoftNavProbe`:** Belum dieksekusi via Console JS bebas karena keterbatasan toolset browser bawaan; soft-navigation telah dikonfirmasi melalui pola jaringan `POST 303` + `GET ...?_rsc=`.
3. **Sub-kasus Ex-Member di Browser:** Belum diuji langsung dengan login akun `Dodi` di browser (sudah lulus pada integration test Supabase live dan HTTP probe produksi `307`).
4. **Risiko Pre-Existing Non-Blocker:** `auth_leaked_password_protection` pada Dashboard Supabase Auth dan ketiadaan rate-limiter terdistribusi eksternal (Redis/Upstash) pada MVP.

---

## 13. Kesimpulan Akhir

### Status Akhir: **`PASS`**

Seluruh skenario kritis isolasi multi-household Phase 2E (`TC-1` s.d. `TC-8`) **berhasil** dijalankan langsung pada **Browser Antigravity nyata** dengan:
- Nol kebocoran data lintas-household (`Alpha`, `Beta`, `ProbeAlpha`, `ProbeGamma`).
- Nol kebocoran state form undangan (termasuk perpindahan **Admin-ke-Admin** `Alpha → ProbeAlpha`).
- Isolasi penuh dua tab browser (`Tab A` vs `Tab B`) meskipun preferensi `active_household_id` berubah.
- Penolakan aman terhadap URL foreign dan UUID tidak valid tanpa redirect loop.
- Nol perubahan kode aplikasi, dependency, migrasi `00001`–`00010`, database, RLS, grants, policies, maupun trigger.

*Pengerjaan berhenti di sini. Server lokal sementara (`localhost:3128`) telah dihentikan dan Phase 3 belum dimulai.*
