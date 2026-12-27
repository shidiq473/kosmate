# KosMate — Product Specification & SRS (MVP)

**Tagline:** *"Live Together. Manage Smarter."*  
**Versi Dokumen:** 1.2 (Final Pre-Implementation Specification)  
**Tanggal:** 26 Desember 2026  
**Bahasa Sistem:** Bahasa Indonesia (default MVP)  
**Zona Waktu Standar Pelaporan:** `Asia/Jakarta` (WIB, tersimpan per household & tervalidasi IANA)  
**Dokumen Pendamping:** [FINANCIAL_LEDGER_RULES.md](./FINANCIAL_LEDGER_RULES.md) · [SECURITY_REVIEW.md](./SECURITY_REVIEW.md)

---

## 1. Ringkasan Eksekutif & Visi Produk

**KosMate** adalah platform manajemen kehidupan bersama berbasis web (*multi-user* & *multi-household*) untuk mahasiswa, penghuni kontrakan, dan pekerja muda yang tinggal bersama. KosMate menyatukan pencatatan pengeluaran bersama, pembagian tagihan otomatis hingga presisi `Rp 1`, pelacakan pembayaran antarpenghuni (*settlements*), penjadwalan piket, dan pelaporan keuangan bulanan dalam satu ruang kerja yang rapi dan transparan.

### 1.1 Analisis Masalah Pengguna

Dalam kehidupan kos bersama atau kontrakan, masalah operasional yang paling sering terjadi meliputi:

| Masalah | Dampak Nyata | Solusi KosMate |
| --- | --- | --- |
| Catatan pengeluaran tercecer di grup chat | Sulit melacak siapa menalangi apa dan kapan | Buku catatan pengeluaran terpusat (`expenses`) dengan kategori, nominal, tanggal, dan bukti catatan |
| Perhitungan pembagian manual rawan salah | Selisih pembulatan rupiah memicu rasa tidak enak | Mesin *Bill Split* otomatis (`equal`, `custom`, `percentage`) berbasis integer `BIGINT` & *Largest Remainder Method* (presisi tepat `Rp 1`) |
| Utang tumpang tindih & klaim bayar ganda | Bingung siapa masih berutang kepada siapa | *Single-Source-of-Truth Ledger* berbasis `settlements`, penyederhanaan utang *Min-Cash-Flow*, dan proteksi *idempotency* |
| Jadwal piket tidak terdokumentasi | Tugas rumah terlewat dan menimbulkan konflik | Modul *Chore Scheduler* dengan penanggung jawab, deadline, indikator *overdue*, dan riwayat penyelesaian |
| Tidak ada gambaran arus kas bulanan | Sulit mengevaluasi penghematan kelompok | Dashboard real-time & Laporan Bulanan visual (Recharts) per kategori dan per kontribusi anggota |

### 1.2 Batasan Ruang Lingkup MVP

**Termasuk dalam MVP:**
- Autentikasi akun, profil pengguna, dan info pembayaran (bank / e-wallet).
- Manajemen multi-household (buat, ubah info, undangan kode/link, daftar anggota, role `admin`/`member`, nonaktifkan/keluar).
- Pengeluaran bersama dengan 3 metode pembagian (`equal`, `custom`, `percentage`).
- Saldo bersih otomatis, rekomendasi *"Siapa Harus Membayar Siapa"*, pencatatan & konfirmasi pelunasan (*settlements*).
- Jadwal piket dan tugas rumah dengan penugasan & riwayat status (`pending` / `completed`).
- Dashboard ringkasan dan Laporan Bulanan dengan grafik Recharts.

**Di luar ruang lingkup MVP (kandidat iterasi lanjutan):**
- Integrasi *payment gateway* otomatis (QRIS/Virtual Account auto-verify).
- OCR struk belanja dan unggah lampiran foto nota ke object storage (schema tetap disiapkan agar mudah diperluas).
- Notifikasi push / WhatsApp bot otomatis.
- Multi-mata uang di luar Rupiah (IDR).

---

## 2. Target Pengguna & Persona

1. **Mahasiswa Rantau (Penghuni Kos Bersama / Sharing Room)**  
   Berbagi biaya galon, gas, Wi-Fi, dan alat kebersihan. Membutuhkan alur pencatatan cepat dari ponsel (< 15 detik) dan tampilan saldo yang jujur serta mudah dipahami.
2. **Penghuni Kontrakan Kelompok (Bendahara / Admin Rumah)**  
   Mengelola tagihan listrik, air, sewa rumah, dan jadwal piket 4–8 orang. Membutuhkan visibilitas siapa yang belum melunasi iuran dan laporan bulanan siap bagikan.
3. **Pekerja Muda (*Co-Living*)**  
   Memiliki frekuensi belanja bersama lebih tinggi dan jadwal kerja padat. Menghargai desain bersih, penyederhanaan transfer agar tidak sering bolak-balik transfer kecil, serta info rekening/e-wallet teman serumah yang mudah diakses.

### Konteks Multi-User & Multi-Household
- Satu pengguna dapat tergabung di **lebih dari satu kelompok kos** (relasi *many-to-many* melalui `household_members`).
- Contoh: Seorang mahasiswa pernah tinggal di *Kos Melati*, pindah ke *Kontrakan Karya*, atau mengelola kelompok *Liburan Bareng*.
- **URL sebagai Sumber Konteks Utama:** Seluruh halaman operasional berada di bawah route eksplisit `/h/[householdId]/...` sehingga membuka dua tab kos berbeda tidak pernah membingungkan target transaksi. Kolom `profile_sensitive_details.active_household_id` hanya digunakan sebagai **preferensi redirect terakhir** yang bersifat privat saat pengguna membuka `/`.
- Penghuni yang pindah kos **tidak dihapus permanen** dari database, melainkan dinonaktifkan (*soft-deactivate*: `status = 'inactive'`, `left_at = NOW()`) sehingga riwayat akuntansi tetap utuh.

---

## 3. Matriks Role & Hak Akses (RBAC per Household)

Hak akses berlaku terpisah untuk setiap kelompok kos (seorang pengguna bisa menjadi `admin` di Kos A sekaligus `member` di Kos B).

| Modul / Aksi | Admin | Member |
| --- | :---: | :---: |
| **Household** — Melihat info & anggota kelompok | Ya | Ya |
| **Household** — Mengubah nama, alamat, deskripsi kos | Ya | Tidak |
| **Household** — Membuat & mencabut undangan (kode / link) | Ya | Tidak |
| **Household** — Mengubah role anggota / menonaktifkan anggota (saldo harus `Rp 0`) | Ya | Tidak |
| **Household** — Keluar sendiri dari kelompok (saldo harus `Rp 0`; admin terakhir tidak boleh keluar sebelum promosi pengganti) | Ya | Ya |
| **Expenses** — Melihat riwayat, versi revisi & detail pengeluaran | Ya | Ya |
| **Expenses** — Menambah pengeluaran baru | Ya | Ya |
| **Expenses** — Merevisi (*amend*) / membatalkan (*void*) pengeluaran milik sendiri (`created_by`) — tanpa hapus permanen | Ya | Ya |
| **Expenses** — Merevisi (*amend*) / membatalkan (*void*) pengeluaran anggota lain | Ya | Tidak |
| **Settlements** — Melihat saldo terkonfirmasi, reservasi pending & saran *"Siapa Harus Membayar Siapa"* | Ya | Ya |
| **Settlements** — Mencatat pembayaran (sebagai `payer` -> status `pending`, atau `payee` -> langsung `completed`) | Ya | Ya |
| **Settlements** — Mengonfirmasi / membatalkan pembayaran `pending` | Ya | Ya (hanya `payee` untuk konfirmasi; `payer`/`payee` untuk batal) |
| **Settlements** — Membalik (*reverse*) settlement `completed` via baris kompensasi audit | Ya | Ya (khusus `payee_id`, alasan wajib) |
| **Settlements** — Mengirim pengingat `pending` (maks. 1x/24 jam) / eskalasi ke `admin` (> 72 jam atau sengketa) | Ya | Ya (pengirim untuk `remind`; pengirim/penerima untuk `escalate`) |
| **Chores** — Melihat jadwal & riwayat tugas rumah | Ya | Ya |
| **Chores** — Membuat / mengedit / menghapus master tugas rumah | Ya | Tidak |
| **Chores** — Menetapkan / mengubah penanggung jawab piket | Ya | Tidak |
| **Chores** — Menandai tugas selesai (`pending` -> `completed`) | Ya | Ya (khusus tugas miliknya) |
| **Dashboard & Report** — Melihat metrik, grafik & laporan bulanan | Ya | Ya |

---

## 4. Software Requirements Specification (SRS) — Kebutuhan Fungsional

### Modul A — Authentication & User Profile (`FR-AUTH`)

| ID | Kebutuhan Fungsional | Kriteria Penerimaan |
| --- | --- | --- |
| `FR-AUTH-01` | **Register** akun baru menggunakan email, password, dan nama lengkap | Validasi email & panjang password (min. 8 karakter); akun otomatis memiliki baris di `public.profiles` melalui database trigger. |
| `FR-AUTH-02` | **Login** menggunakan email & password | Sesi tersimpan aman melalui cookie HTTP-only (`@supabase/ssr`); pesan error ramah tanpa membocorkan apakah email terdaftar. |
| `FR-AUTH-03` | **Logout** pengguna | Sesi dibersihkan dari server & browser, diarahkan ke `/login`. |
| `FR-AUTH-04` | **User Profile, Avatar Inisial & Privasi Info Pembayaran** | Pengguna dapat memperbarui nama lengkap, nomor telepon, dan info rekening/e-wallet (`payment_info`). **Upload file avatar ditunda dari MVP** (tampilan memakai komponen *inisial nama* deterministik). **Kontrol privasi wajib:** `phone_visibility` (default `private` / `household_active`) dan `payment_info_visibility` (default `household_active` / `counterparties_only` / `private`) hanya berlaku untuk anggota aktif satu kos. |
| `FR-AUTH-05` | **Protected Routes & Session Refresh** | Seluruh route `/h/[householdId]/...` dan `/account/profile` wajib terautentikasi; pengguna belum login dialihkan ke `/login`; pengguna login dengan 0 household dialihkan ke `/onboarding`. |

### Modul B — Household Management (`FR-HH`)

| ID | Kebutuhan Fungsional | Kriteria Penerimaan |
| --- | --- | --- |
| `FR-HH-01` | **Membuat kelompok kos** | Menentukan nama kos (wajib), alamat (opsional), dan deskripsi (opsional). Pembuat otomatis ditetapkan sebagai `admin` aktif melalui RPC atomik `create_household_with_admin`. |
| `FR-HH-02` | **Mengatur informasi kos** | Hanya `admin` yang dapat memperbarui nama, deskripsi, alamat, dan zona waktu pelaporan kelompok. |
| `FR-HH-03` | **Mengundang penghuni (Hashed & Tampil Sekali)** | `admin` dapat membuat undangan berupa **invitation code** singkat (contoh: `KM-8F3K-9P`) sekaligus **invitation link** (`/join?token=...`). Database **hanya** menyimpan hash SHA-256 (`code_hash`, `token_hash`) dan `code_hint` (`KM-••••-9P`); plaintext ditampilkan satu kali saat dibuat. Undangan memiliki `expires_at`, `max_uses`, dan dapat dicabut (`revoked`). |
| `FR-HH-04` | **Bergabung melalui kode atau link** | Pengguna login dapat memasukkan kode atau membuka link undangan. Sistem melakukan hash input sebelum mencocokkan di database, memvalidasi masa berlaku, sisa kuota, dan status keanggotaan dengan `FOR UPDATE` row lock. |
| `FR-HH-05` | **Household Switcher & Daftar Anggota** | Berpindah melalui route `/h/[householdId]/...`. Daftar anggota menampilkan anggota aktif beserta `phone`/`payment_info` yang dimasking sesuai pengaturan privasi (mantan anggota tidak menerima maupun mengekspos data kontak sensitif), serta riwayat anggota nonaktif untuk penelusuran transaksi lama. |
| `FR-HH-06` | **Aturan Keluar / Menonaktifkan Anggota** | Diblokir apabila `confirmed_balance(user) != 0` atau masih terdapat settlement `pending` (`pending_out > 0` atau `pending_in > 0`). Admin terakhir tidak dapat keluar/diturunkan rolenya sebelum mengangkat minimal 1 admin lain. |

### Modul C — Shared Expense (`FR-EXP`)

| ID | Kebutuhan Fungsional | Kriteria Penerimaan |
| --- | --- | --- |
| `FR-EXP-01` | **Kategori pengeluaran terstandar** | Mendukung 8 kategori: `Listrik & Air` (`utilities`), `Internet` (`internet`), `Bahan Makanan` (`groceries`), `Kebersihan` (`cleaning`), `Galon & Gas` (`gas_water`), `Perbaikan` (`maintenance`), `Sewa` (`rent`), `Lainnya` (`other`). |
| `FR-EXP-02` | **Menambahkan pengeluaran bersama** | Field wajib: judul, kategori, nominal integer Rupiah (`BIGINT`, rentang `Rp 1` s.d. **`Rp 50.000.000`** dari konfigurasi tunggal), tanggal (`DATE`, tidak melampaui `hari ini + 1 hari` di timezone household), pembayar/penalang (`paid_by` anggota aktif), metode pembagian, peserta aktif (min. 1), dan catatan (opsional). |
| `FR-EXP-03` | **Riwayat pengeluaran, versi & filter** | Menampilkan pengeluaran `'active'` terurut `expense_date DESC` (dengan toggle opsional melihat riwayat `'superseded'` / `'voided'`), dapat difilter berdasarkan bulan (`YYYY-MM`), kategori, pembayar (`paid_by`), dan pencarian judul. |
| `FR-EXP-04` | **Revisi (*Amend*) & Pembatalan (*Void*) — Tanpa Hapus Permanen** | Pengeluaran **tidak pernah di-`DELETE` permanen**. Hanya `created_by` atau `admin` aktif yang dapat merevisi atau membatalkan. Revisi menandai baris lama `'superseded'` dan membuat versi baru (`v2`, dst.) beserta `expense_shares` baru yang immutable. Pembatalan menandai `'voided'` dengan alasan wajib. Keduanya menolak eksekusi bila memicu konflik reservasi `pending` settlement (`PENDING_SETTLEMENT_CONFLICT`). |

### Modul D — Automatic Bill Split & Settlements (`FR-SPLIT`, `FR-SETTLE`)

| ID | Kebutuhan Fungsional | Kriteria Penerimaan |
| --- | --- | --- |
| `FR-SPLIT-01` | **Equal Split** | Membagi nominal rata ke `n` peserta terpilih. Dasar: `floor(amount / n)`, sisa `r = amount % n` didistribusikan `+Rp 1` secara deterministik kepada `r` peserta pertama terurut `user_id ASC`. Total wajib sama persis dengan `amount`. |
| `FR-SPLIT-02` | **Custom Amount Split** | Pengguna memasukkan nominal integer Rupiah per peserta. Sistem menolak penyimpanan jika `SUM(share_amount) != amount` (selisih `±Rp 1` tidak ditoleransi). |
| `FR-SPLIT-03` | **Percentage Split** | Pengguna memasukkan persentase (disimpan sebagai integer *basis points* `percentage_bps` `0..10000`, tanpa *floating-point*) dengan validasi `SUM(percentage_bps) === 10000` (`100.00%`). Alokasi Rupiah bulat menggunakan **Largest Remainder Method (Hamilton's Method)** dengan *tie-breaker* `user_id ASC`. |
| `FR-SPLIT-04` | **Preview Pembagian Real-Time** | Form tambah/edit pengeluaran menampilkan pratinjau nominal per anggota dan indikator *selisih Rp 0* sebelum tombol Simpan aktif. |
| `FR-SETTLE-01` | **Saldo Terkonfirmasi vs Reservasi Pending** | `expense_shares` tidak memiliki boolean `is_paid`. `confirmed_balance(u)` hanya menghitung `expenses` `'active'` dan `settlements` `'completed'` (termasuk baris `'reversal'`). Settlement `'pending'` membentuk reservasi (`pending_out`, `pending_in`) sehingga `projected_balance(u) = confirmed_balance(u) + pending_out(u) - pending_in(u)`. Detail rumus lihat [FINANCIAL_LEDGER_RULES.md](./FINANCIAL_LEDGER_RULES.md). |
| `FR-SETTLE-02` | **Daftar "Siapa Harus Membayar Siapa", Pengingat & Eskalasi** | Saran transfer *Min-Cash-Flow* dihitung dari `projected_balance` agar nominal yang sudah diajukan tidak direkomendasikan ulang. Baris `'pending'` ditampilkan terpisah pada panel *"Menunggu Konfirmasi Penerima"*. **Tanpa auto-expire/auto-cancel:** bila > 72 jam tampil badge **"Perlu Ditindaklanjuti"**, pengirim dapat mengirim pengingat (1x/24 jam), dan pengirim/penerima dapat **mengeskalasi** ke `admin` aktif dengan catatan wajib. |
| `FR-SETTLE-03` | **Pencatatan, Konfirmasi, Pembatalan & Reversal** | Nominal `A` wajib memenuhi `0 < A <= min(available_debt(payer), available_credit(payee), Rp 50.000.000)` di bawah advisory lock household. Pembatalan `'pending'` bersifat terminal (alasan wajib bagi `payee`/`admin`). Koreksi settlement `'completed'` dilakukan melalui `reverse_completed_settlement` oleh `payee_id` atau `admin` aktif dengan alasan wajib (baris kompensasi `'reversal'` terhubung + audit log + pencegahan reversal ganda). |

### Modul E — Chore Scheduler (`FR-CHORE`)

| ID | Kebutuhan Fungsional | Kriteria Penerimaan |
| --- | --- | --- |
| `FR-CHORE-01` | **Master tugas rumah** | `admin` dapat membuat tugas rumah (judul, deskripsi, frekuensi: `once`, `daily`, `weekly`, `monthly`, status aktif). |
| `FR-CHORE-02` | **Penugasan, deadline & anti-duplikasi siklus** | Setiap penugasan (`chore_assignments`) menunjuk satu anggota aktif (`assigned_to`), `scheduled_date` (`DATE`), dan `due_at` (`TIMESTAMPTZ`). Constraint unik `(chore_id, scheduled_date)` mencegah duplikasi jadwal untuk tugas berulang. |
| `FR-CHORE-03` | **Checklist penyelesaian** | Anggota yang ditugaskan (atau `admin`) dapat menandai status `pending` menjadi `completed`, otomatis mencatat `completed_at` dan `completed_by`. |
| `FR-CHORE-04` | **Indikator Overdue & Riwayat** | Tugas `pending` yang melewati `due_at` ditandai badge `Terlambat`. Riwayat tugas selesai dapat ditinjau berdasarkan periode & anggota. |

### Modul F — Dashboard (`FR-DASH`)

Menampilkan ringkasan satu layar untuk household aktif:
1. **KPI Cards (4 metrik utama):**
   - Total pengeluaran bulan berjalan (beserta perbandingan persen terhadap bulan lalu).
   - Posisi saldo bersih saya (Piutang hijau / Utang merah / Impas netral).
   - Jumlah tagihan / transfer belum lunas (jumlah kewajiban & pending konfirmasi).
   - Tugas piket menunggu minggu ini (dan indikator jika ada yang terlambat).
2. **Ringkasan Kewajiban ("Siapa Membayar Siapa"):** Daftar transfer hasil *Min-Cash-Flow* dengan tombol aksi cepat *"Catat Bayar"* atau *"Konfirmasi"*.
3. **Saldo Kewajiban Anggota:** Ringkasan `net_balance` tiap penghuni aktif dengan format angka `tabular-nums`.
4. **Jadwal Piket Terdekat:** Maksimal 5 penugasan mendatang / terlambat beserta tombol centang selesai.
5. **Grafik Pengeluaran Bulanan (Recharts):** Bar/Area chart tren pengeluaran 6 bulan terakhir.
6. **Aktivitas Terbaru:** Linimasa gabungan 10 aktivitas terakhir (pengeluaran baru, pelunasan tercatat/dikonfirmasi, dan piket selesai).

### Modul G — Monthly Report (`FR-REPORT`)

1. **Pemilih Periode (`YYYY-MM`)** berbasis `households.timezone` (default `Asia/Jakarta`).
2. **Bagian A — Aktivitas Pengeluaran Bulan Terpilih (`expense_date`):** Hanya menghitung pengeluaran berstatus `'active'`, total vs bulan lalu, rata-rata per anggota aktif, breakdown kategori (Recharts + tabel), serta `period_paid`, `period_share`, dan `period_expense_delta` per anggota.
3. **Bagian B — Aktivitas Pelunasan Bulan Terpilih (`payment_date`):** Menghitung settlement berstatus `'completed'` (termasuk baris `'reversal'`) secara terpisah dari bulan terjadinya pengeluaran (`period_settled_out`, `period_settled_in`, `period_settlement_delta`). Daftar `'pending'` ditampilkan informatif dan tidak masuk angka delta.
4. **Bagian C — Rekonsiliasi Saldo Kumulatif:** `opening_balance + period_expense_delta + period_settlement_delta = closing_balance` untuk tiap anggota beserta ringkasan status tagihan akhir.

---

## 5. Kebutuhan Non-Fungsional (NFR)

| Kategori | Target & Standar |
| --- | --- |
| **Correctness** | Uang disimpan sebagai PostgreSQL `BIGINT` (`Rp 1` s.d. **`Rp 50.000.000`** dari satu sumber konfigurasi per runtime), ditransportasikan sebagai `MoneyString` JSON, dan dihitung dengan TypeScript `bigint` (tanpa floating-point). Invariant `SUM(share_amount) === expense.amount` dan `SUM(confirmed_balance) === 0n` selalu terjaga. |
| **Security & Privacy** | Keamanan berlapis (*defense-in-depth*): verifikasi sesi & `householdId` di Server Actions, RLS `TO authenticated` di seluruh tabel, pembatasan `SECURITY DEFINER` di schema `private`, `GRANT/REVOKE` least-privilege, hash SHA-256 kode/token undangan, serta pemisahan privasi `phone`/`payment_info`. Detail & batasan RLS lihat [SECURITY_REVIEW.md](./SECURITY_REVIEW.md). |
| **Reliability & Atomicity** | Operasi multi-tabel (`create_household`, `accept_invitation`, `create/update_expense`, `record_settlement`) berjalan di dalam transaksi PostgreSQL atomik (*all-or-nothing*). |
| **Performance** | Menggunakan React Server Components untuk pembacaan awal, index komposit pada kolom filter RLS & laporan, serta target *Largest Contentful Paint* (LCP) < 2,5 detik di jaringan 4G. |
| **Usability & Accessibility** | Responsif penuh dari `375px` (mobile) hingga `1440px+` (desktop). Kontras warna memenuhi WCAG AA (`>= 4.5:1`), navigasi keyboard berfungsi pada form/dialog, label form & pesan error aksesibel. |
| **Maintainability** | Strict TypeScript, pemisahan tegas antara `src/domain/` (logika bisnis murni), `src/features/` (aksi & komponen modul), dan `src/components/ui/` (primitif UI reusable). |

---

## 6. Spesifikasi Sistem Desain UI/UX (SaaS Design System)

### 6.1 Prinsip Visual
Modern, Minimalist, Clean, Premium, Friendly, dan Professional. Menghindari estetika generik AI (tanpa gradient ungu/biru mencolok, tanpa kartu bertumpuk berlebihan, tanpa animasi dekoratif yang mengganggu, dan tanpa elemen visual tanpa fungsi).

### 6.2 Palette & Design Tokens

| Token | Nilai Hex | Penggunaan |
| --- | --- | --- |
| `--color-primary` | `#1B4332` | *Forest Green* — CTA utama, active nav indicator, aksen brand |
| `--color-primary-hover` | `#2D6A4F` | Hover/focus state tombol utama |
| `--color-primary-subtle` | `#E8F3EE` | Background chip aktif, highlight baris terpilih |
| `--color-bg-canvas` | `#FAF9F5` | *Off-white/Cream* — background utama aplikasi |
| `--color-bg-surface` | `#FFFFFF` | Panel konten, tabel, modal, dan form |
| `--color-bg-muted` | `#F4F2EC` | Surface sekunder, header tabel, container sidebar/filter |
| `--color-border` | `#E6E4DD` | Border halus `1px` pemisah panel tanpa bayangan berat |
| `--color-text-primary` | `#1C1F1D` | Judul, angka KPI, teks utama |
| `--color-text-secondary` | `#5C6460` | Label, deskripsi pendukung, metadata |
| `--color-text-muted` | `#8C9490` | Placeholder, timestamp sekunder |
| `--color-accent-sage` | `#74A892` | *Muted Sage* — seri grafik, progress bar, aksen lembut |
| `--color-accent-sage-soft` | `#D8E2DC` | Background badge netral / elemen pendukung |
| `--color-success` | `#1E6F50` | Status lunas, piutang positif, tugas selesai |
| `--color-warning` | `#B7791F` | Status `pending` konfirmasi, deadline mendekat |
| `--color-danger` | `#B42318` | Utang/kewajiban bayar, tugas `Terlambat`, validasi error |

### 6.3 Tipografi & Format Angka
- **Font Family:** `Plus Jakarta Sans` (utama, dimuat via `next/font/google`) dengan fallback `Inter`, system sans-serif.
- **Skala Tipografi:** Judul halaman `24px–28px` semi-bold (`tracking-tight`), judul bagian `16px–18px` semi-bold, body `14px` regular, caption/badge `12px` medium.
- **Format Uang Wajib:** Seluruh nominal Rupiah, saldo, tabel keuangan, dan tooltip grafik **wajib** memakai `font-variant-numeric: tabular-nums` dan formatter standar `Rp 125.000` (tanpa desimal `,00`).

### 6.4 Struktur Layout & Navigasi
- **Desktop (`>= 1024px`):** Persistent Sidebar kiri (`240px`) berisi Brand KosMate, *Household Switcher*, menu navigasi utama (`Dashboard`, `Pengeluaran`, `Tagihan & Saldo`, `Jadwal Piket`, `Laporan`, `Anggota`), serta profil pengguna di bagian bawah. Area konten utama memiliki `max-w-7xl` dengan ruang bernapas konsisten.
- **Mobile (`< 1024px`):** Top header ringkas (nama kos + tombol ganti kos) dan *Bottom Navigation Bar* (5 tab utama: `Dashboard`, `Catat` / `Pengeluaran`, `Saldo`, `Piket`, `Menu`) agar nyaman dioperasikan satu tangan.

### 6.5 Standar 4 State UI Wajib di Setiap Modul
1. **Loading State:** Skeleton shimmer lembut sesuai bentuk konten (tabel, KPI card, chart), bukan spinner tunggal layar penuh.
2. **Empty State:** Pesan ramah yang menjelaskan konteks kosong + ikon Lucide tipis + satu CTA primer yang jelas (mis. *"Belum ada pengeluaran bulan ini — Tambah Pengeluaran"*).
3. **Error State:** Banner/panel terstruktur dengan bahasa manusiawi (tanpa menampilkan *raw stack trace* atau kode PostgreSQL mentah) + tombol *"Coba Lagi"*.
4. **Validation Feedback:** Pesan validasi inline tepat di bawah field terkait secara instan, ditambah ringkasan error dari server apabila ditolak oleh aturan bisnis/database.
