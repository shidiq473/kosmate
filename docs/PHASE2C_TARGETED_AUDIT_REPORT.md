# KosMate — Phase 2C Targeted Security Audit Report
## Idempotency, Deduplikasi Household Creation & Streamed `NEXT_REDIRECT`

**Tanggal Audit:** 27 Desember 2026  
**Mode:** **READ-ONLY AUDIT** *(tidak ada perubahan kode, tidak ada migrasi baru, tidak ada operasi tulis ke database)*  
**Proyek Supabase:** `kosmate` (`rmczgjbaeozflinrbgrk`) — PostgreSQL `17.12.0.012`, region `ap-southeast-1`  
**Status Audit Awal (27 Des 2026, Read-Only):** **`FAIL`** *(khusus pada jaminan idempotency & deduplikasi household creation lintas-instance/database-level)*  
**Status Pasca-Remediasi (`00009`, 27 Des 2026):** **`PASS`** *(seluruh temuan `IDEM-01..05` telah **`RESOLVED`** dan diverifikasi terhadap PostgreSQL live & 2 proses OS terpisah; lihat [`PHASE2C_IDEMPOTENCY_REMEDIATION_REPORT.md`](./PHASE2C_IDEMPOTENCY_REMEDIATION_REPORT.md))*

### Matriks Resolusi Temuan Pasca-Remediasi (`00009`)

| ID | Status Awal | Status Pasca-Remediasi | Bukti Perbaikan |
| --- | :---: | :---: | --- |
| `IDEM-01` | Tinggi (`FAIL`) | **`RESOLVED`** | Migrasi `00009`: `private.acquire_user_household_create_lock` (`pg_advisory_xact_lock`, namespace `202602`) + tabel persisten `private.household_creation_idempotency` (PK `(user_id, idempotency_key)`, `UNIQUE (household_id)`, RLS default-deny). |
| `IDEM-02` | Tinggi (`FAIL`) | **`RESOLVED`** | Query `SELECT` TOCTOU dan `Date.now()` Node dihapus dari `service.ts`; duplicate suppression 60 detik kini berjalan di dalam transaksi ber-lock PostgreSQL memakai `pg_catalog.now()`. |
| `IDEM-03` | Sedang (`FAIL`) | **`RESOLVED`** | Fingerprint SHA-256 deterministik length-prefixed diterapkan di PostgreSQL dan cache lokal; reuse `idempotency_key` dengan payload berbeda ditolak `IDEMPOTENCY_KEY_CONFLICT`. |
| `IDEM-04` | Sedang (`FAIL`) | **`RESOLVED`** | Seluruh jalur PostgREST RPC langsung melewati advisory lock, pengecekan `idempotency_key`, dan suppression 60 detik. |
| `IDEM-05` | Sedang (`FAIL`) | **`RESOLVED`** | Ditambahkan worker OS terpisah `tests/integration/helpers/create-household-worker.mjs` yang di-spawn sebagai **2 proses Node.js berbeda** (`spawn(process.execPath, ...)`) pada `phase2c-household-onboarding.integration.test.ts` (skenario 4 & 5 lulus). |
| `REDIR-01` | Rendah (`AMAN`) | Accepted / Monitored | Perilaku standar Suspense streaming `loading.tsx` Next.js; `Cache-Control: private, no-cache, no-store` dan nol kebocoran data terkonfirmasi ulang melalui HTTP probe. |

> **Ringkasan Eksekutif:** Implementasi **isolasi RLS**, **verifikasi sesi SSR `getUser()`**, **proteksi kepemilikan/role**, **error scrubbing**, dan **keamanan streamed `NEXT_REDIRECT` (tanpa kebocoran data)** dinyatakan **memadai**. Namun, untuk aspek yang diaudit secara terarah (**idempotency & pencegahan duplikasi household creation**), statusnya **`FAIL`** karena **tidak ada locking transaksi maupun unique/idempotency constraint di PostgreSQL**, sehingga dua request paralel dari instance serverless berbeda (skenario realistis di Vercel) atau dua panggilan RPC langsung tetap dapat membuat **dua household duplikat** sekaligus.

---

## 1. Cakupan & Sumber Bukti Forensik

Audit memeriksa langsung implementasi aktual baris demi baris dan katalog PostgreSQL live (tanpa mengandalkan nama fungsi atau komentar):

- **Kode Aplikasi:**
  - [`src/features/households/idempotency.ts`](../src/features/households/idempotency.ts) (baris `1–131`)
  - [`src/features/households/service.ts`](../src/features/households/service.ts) (baris `1–128`)
  - [`src/features/households/actions.ts`](../src/features/households/actions.ts) (baris `1–70`)
  - [`src/features/households/queries.ts`](../src/features/households/queries.ts) (baris `1–208`)
  - [`src/features/households/components/create-household-form.tsx`](../src/features/households/components/create-household-form.tsx) (baris `1–202`)
  - [`src/lib/supabase/rpc.ts`](../src/lib/supabase/rpc.ts) (baris `165–190`)
  - [`src/app/(onboarding)/onboarding/loading.tsx`](../src/app/(onboarding)/onboarding/loading.tsx) (baris `1–27`)
  - [`src/app/(dashboard)/h/[householdId]/loading.tsx`](../src/app/(dashboard)/h/%5BhouseholdId%5D/loading.tsx) (baris `1–26`)
  - [`tests/integration/phase2c-household-onboarding.integration.test.ts`](../tests/integration/phase2c-household-onboarding.integration.test.ts) (pengujian paralel satu proses)
- **Katalog PostgreSQL Live (`rmczgjbaeozflinrbgrk`):**
  - `pg_proc` (`public.create_household_with_admin`): `prosecdef = true`, `proconfig = ["search_path=\"\""]`, `anon_exec = false`, `auth_exec = true`.
  - `pg_constraint`, `pg_indexes`, `pg_trigger`, `pg_policies` pada `public.households`, `public.household_members`, dan `public.audit_logs`.
- **Inspeksi Payload HTTP Live (Read-Only):**
  - Pengambilan body HTML aktual pada `GET /onboarding` dan `GET /h/<foreignHouseholdId>` terhadap `next start` (`127.0.0.1:3116`) memakai sesi cookie `@supabase/ssr` `sec-admin-kos1@kosmate.test`.

---

## 2. Jawaban Terarah atas 7 Pertanyaan Verifikasi Idempotency

### 2.1 Di mana tiga lapis deduplikasi diterapkan?

| Lapisan | Lokasi File & Baris | Mekanisme Aktual | Cakupan Proteksi |
| --- | --- | --- | --- |
| **Lapis 1 (In-Process Mutex)** | [`idempotency.ts:13,37–59`](../src/features/households/idempotency.ts#L37-L59) & [`service.ts:28`](../src/features/households/service.ts#L28) | `inFlightUserLocks = new Map<string, Promise<unknown>>()` menserialisasi panggilan per `userId` | **1 proses Node.js saja** |
| **Lapis 2 (In-Process Idempotency Cache)** | [`idempotency.ts:14,61–89`](../src/features/households/idempotency.ts#L61-L89) & [`service.ts:29–35,120`](../src/features/households/service.ts#L29-L35) | `idempotencyCache = new Map<string, CachedHouseholdCreation>()` (TTL 10 menit, maks. 500 entri) | **1 proses Node.js saja** (hilang saat cold start / restart / beda instance) |
| **Lapis 3 (App-Level Read-Before-Write 60s)** | [`service.ts:38–92`](../src/features/households/service.ts#L38-L92) & [`idempotency.ts:107–131`](../src/features/households/idempotency.ts#L107-L131) | `SELECT` household aktif milik `created_by = userId`, lalu `classifyExistingOwnedHouseholdDuplicate` (jendela `60_000` ms) sebelum memanggil RPC | **Lintas-instance hanya untuk request berurutan (*sequential*)**, **BUKAN** request bersamaan (*concurrent TOCTOU race*) |
| **Perlindungan UI (Tambahan)** | [`create-household-form.tsx:28–35,187`](../src/features/households/components/create-household-form.tsx#L28-L35) | Tombol `disabled={pending}` dari `useActionState` + hidden input `idempotencyKey` per server render | Browser/UX saja |
| **Lapis Database (TIDAK ADA)** | `public.create_household_with_admin`, `public.households` | **Tidak ada** `p_idempotency_key`, **tidak ada** `pg_advisory_xact_lock`, **tidak ada** `UNIQUE` constraint selain `households_pkey (id)` | **Nol proteksi duplikasi** |

*(Catatan: `household_members_unique UNIQUE (household_id, user_id)` hanya mencegah dua keanggotaan di household **yang sama**, bukan dua household berbeda dengan UUID baru.)*

### 2.2 Apakah mekanisme 60 detik berada di memory satu server instance, shared storage, atau database?

- Perhitungan `nowMs - createdMs <= RECENT_HOUSEHOLD_DEDUP_WINDOW_MS` (`60_000` ms) **membaca kolom `created_at` dari database**, tetapi:
  1. Perbandingan dilakukan di **memory Node.js** (`Date.now()` vs `Date.parse(latest.createdAt)` di [`idempotency.ts:107–128`](../src/features/households/idempotency.ts#L107-L128)), bukan oleh query/constraint PostgreSQL — sehingga rentan *clock skew* antar server dan database.
  2. Keputusan **`SELECT` lalu `INSERT`** tidak berada dalam satu transaksi database ber-lock (**classic TOCTOU: Time-of-Check to Time-of-Use**).
  3. Tidak ada shared storage (seperti Redis/Upstash) maupun tabel idempotency di database.

### 2.3 Apakah dua request bersamaan pada dua server instance dapat membuat dua household?

- **Ya.** Di lingkungan multi-instance/serverless (seperti Vercel):
  - Instance A dan Instance B masing-masing memiliki `inFlightUserLocks` dan `idempotencyCache` kosong yang terpisah.
  - Keduanya menjalankan `SELECT ... FROM public.households WHERE created_by = userId` (`service.ts:38–43`) pada waktu hampir bersamaan dan keduanya menerima `[]`.
  - Keduanya melewati `classifyExistingOwnedHouseholdDuplicate` dengan hasil `{ kind: "none" }`.
  - Keduanya memanggil `public.create_household_with_admin(...)` (`service.ts:94–102`).
  - Karena PostgreSQL tidak memiliki lock per `v_uid` maupun unique constraint `(created_by, normalized_name)` / `idempotency_key`, **keduanya akan commit dan menciptakan 2 baris `public.households` berbeda, 2 baris `public.household_members` (`admin`), dan 2 baris `public.audit_logs` (`household.created`).**

### 2.4 Apakah dua request dengan user yang sama dapat menghasilkan household duplikat?

- **Ya**, dalam tiga skenario nyata:
  1. **Dua request paralel dari dua server instance** (lihat 2.3).
  2. **Dua panggilan langsung ke PostgREST RPC `/rest/v1/rpc/create_household_with_admin`** oleh client terautentikasi (melewati Server Action dan `service.ts` sepenuhnya).
  3. **Retry setelah melewati 60 detik** jika user tidak membawa `idempotencyKey` lama (mis. refresh halaman `/onboarding?mode=create` membuat `randomUUID()` baru) — khusus untuk nama yang berbeda akan langsung membuat household baru, sementara nama yang sama setelah 60 detik akan ditolak `active_name_conflict` di `service.ts` (tetap lolos bila memanggil RPC langsung).

### 2.5 Apakah RPC memiliki transaction-level locking atau constraint yang mencegah duplikasi?

- **Tidak.** Verifikasi langsung dari `pg_proc.prosrc` (`public.create_household_with_admin`) dan katalog `pg_constraint` / `pg_indexes`:
  - **Tidak ada** pemanggilan `pg_advisory_xact_lock` maupun `SELECT ... FOR UPDATE`.
  - **Tidak ada** parameter `p_idempotency_key`.
  - **`public.households` constraints:** hanya `households_pkey (id)`, `households_created_by_fkey`, `households_name_check`, `households_address_check`, `households_description_check`, `households_timezone_check`.
  - **`public.households` indexes:** hanya `households_pkey` (`UNIQUE (id)`) dan `idx_households_created_by` (non-unique B-tree).
  - **`public.households` triggers:** `trg_households_audit`, `trg_households_guard` (validasi timezone & immutability `id`/`created_by`/`created_at`), `trg_households_updated_at`. Tidak ada trigger deduplikasi.
  - **`public.household_members`:** memiliki `household_members_unique UNIQUE (household_id, user_id)`, namun karena setiap panggilan RPC membuat `v_hh_id = gen_random_uuid()` baru, constraint ini **tidak pernah** terpicu oleh duplikasi household.

### 2.6 Apakah kegagalan setelah database commit tetapi sebelum respons diterima dapat menyebabkan duplikasi saat retry?

- **Tergantung waktu retry dan jalur akses:**
  - **Via Server Action dalam <= 60 detik (nama sama):** retry akan melihat baris `households` yang baru commit pada langkah `SELECT` (`service.ts:38–62`), mengklasifikasikannya sebagai `recent_replay`, lalu mengembalikan `householdId` yang sama **tanpa membuat baris baru** (asalkan tidak ada *clock skew* > 60s).
  - **Via Server Action > 60 detik (nama sama):** `classifyExistingOwnedHouseholdDuplicate` mengembalikan `active_name_conflict` sehingga tidak membuat duplikat, **tetapi** juga tidak memulihkan UX redirect ke household yang sudah telanjur dibuat (user menerima pesan error konflik).
  - **Via Server Action dengan perubahan minor pada nama** (mis. mengubah *"Kos Melati"* menjadi *"Kos Melati 1"* saat retry) atau **via direct PostgREST RPC**: duplikasi **akan terjadi**.
  - **Via `idempotencyCache` dengan `idempotencyKey` sama namun payload berbeda:** ditemukan **cacat logika tambahan** pada [`service.ts:29–35`](../src/features/households/service.ts#L29-L35) — `getCachedHouseholdCreation(userId, input.idempotencyKey)` langsung mengembalikan `householdId` lama **tanpa memeriksa kesamaan payload** (`name`, `timezone`, `address`, `description`). Seharusnya replay dengan `idempotencyKey` sama dan payload berbeda ditolak sebagai `IDEMPOTENCY_KEY_CONFLICT` (konsisten dengan kontrak `record_settlement`).

### 2.7 Apakah tombol submit yang dinonaktifkan hanya menjadi perlindungan UI, atau ada perlindungan server/database juga?

- Tombol `disabled={pending}` ([`create-household-form.tsx:187`](../src/features/households/components/create-household-form.tsx#L187)) adalah perlindungan **UI saja**.
- Perlindungan **server** memang ada (`withUserHouseholdCreateLock`, `idempotencyCache`, dan cek `SELECT` 60 detik di `service.ts`), **tetapi** hanya efektif penuh di dalam satu proses Node.js atau untuk request yang berurutan (*sequential*).
- Perlindungan **database** terhadap duplikasi household **tidak ada sama sekali**.

---

## 3. Analisis Risiko

| ID | Temuan / Vektor Kegagalan | Tingkat | Kemungkinan di Produksi (Vercel) | Dampak |
| --- | --- | :---: | --- | --- |
| `IDEM-01` | Tidak ada `pg_advisory_xact_lock` maupun `idempotency_key` di `public.create_household_with_admin` / `public.households` | **Tinggi** | **Tinggi** pada multi-instance serverless / retry jaringan | Dua request paralel di 2 instance berbeda membuat 2 household, 2 membership `admin`, dan 2 `audit_logs` duplikat. |
| `IDEM-02` | Cek `SELECT` 60 detik di `service.ts:38–62` bersifat *read-before-write* (TOCTOU) | **Tinggi** | **Sedang–Tinggi** | Race window nyata antara `SELECT` dan commit RPC; juga bergantung pada `Date.now()` Node vs `created_at` DB (*clock skew*). |
| `IDEM-03` | `getCachedHouseholdCreation` (`service.ts:29–35`) tidak memvalidasi kecocokan payload saat `idempotencyKey` sama | **Sedang** | **Rendah–Sedang** | Request retry dengan `idempotencyKey` sama dan payload berbeda diam-diam mengembalikan `householdId` lama tanpa error konflik. |
| `IDEM-04` | Direct PostgREST RPC call melewati seluruh deduplikasi aplikasi | **Sedang** | **Sedang** (klien termodifikasi / integrasi API) | Pemanggil terautentikasi dapat membuat household duplikat tak terbatas (spam/noise data). |
| `IDEM-05` | Unit/integration test Phase 2C hanya menguji paralelisme dalam **1 proses Node.js** | **Sedang** | — (cakupan pengujian) | Memberi rasa aman semu bahwa `Promise.all` sudah membuktikan keamanan lintas-instance. |
| `REDIR-01` | `loading.tsx` menyebabkan `redirect()` mengirim HTTP `200` + payload streaming `NEXT_REDIRECT` | **Rendah** | **Pasti** pada `/onboarding` & `/h/[foreign]` | Tidak ada kebocoran data, namun klien non-browser yang hanya memeriksa status HTTP `3xx` akan melihat `200`. |

---

## 4. Rancangan Concurrency Testing & Status Eksekusi

### 4.1 Status Eksekusi Saat Audit Ini

- **Pengujian tulis multi-proses terhadap database staging `rmczgjbaeozflinrbgrk` TIDAK dijalankan pada audit ini** karena:
  1. Instruksi audit secara eksplisit menetapkan **`MODE: READ-ONLY AUDIT. DO NOT MODIFY CODE OR DATABASE.`**
  2. Tabel `public.audit_logs` dilindungi trigger **`trg_audit_logs_immutable`** (`IMMUTABLE_LEDGER`), sehingga setiap household sintetis baru akan meninggalkan jejak permanen yang tidak dapat dibersihkan tanpa SQL destruktif.
- **Catatan Transparansi Bukti Sebelumnya:** Pengujian di [`phase2c-household-onboarding.integration.test.ts:127–163`](../tests/integration/phase2c-household-onboarding.integration.test.ts) hanya menjalankan `Promise.all` **dalam satu proses Node.js**, sehingga hanya membuktikan efektivitas `inFlightUserLocks` in-memory — **bukan** keamanan lintas-instance.

### 4.2 Rancangan 5 Skenario Concurrency Test (Untuk Eksekusi Pasca-Perbaikan)

Gunakan database *ephemeral* / branch Supabase khusus uji atau akun sintetis terisolasi:

| # | Skenario | Cara Eksekusi | Ekspektasi Sebelum Fix (Kondisi Saat Ini) | Kriteria Lulus Setelah Fix (`00009`) |
| --- | --- | --- | --- | --- |
| 1 | **2 request bersamaan, user sama, 1 proses** | `Promise.all([actionA, actionB])` dengan `idempotencyKey` sama & payload sama | Lulus (1 household, tertahan `inFlightUserLocks`) | Lulus: **tepat 1** baris `households`, **1** `household_members`, **1** `audit_logs`; kedua respons mengembalikan `household_id` sama (`replayed: true` pada yang kedua). |
| 2 | **Request berulang berurutan dalam jendela 60 detik** | Panggil A hingga commit, lalu panggil B 5 detik kemudian (nama sama, baik dengan maupun tanpa `idempotencyKey`) | Lulus via Server Action (tertahan `SELECT` 60s), gagal jika via direct RPC | Lulus baik via Server Action maupun direct RPC: **tepat 1** household, respons kedua `replayed: true`. |
| 3 | **2 request bersamaan dari 2 server instance berbeda** | Jalankan **2 proses Node.js terpisah** (port `3201` & `3202`, memori terpisah), sinkronkan barrier dengan `Promise.all([fetch(3201), fetch(3202)])` memakai cookie user sama & `idempotencyKey` sama | **GAGAL (`IDEM-01`/`IDEM-02`)**: kedua instance dapat membuat 2 household berbeda | Lulus: **tepat 1** baris `households`, **1** `household_members`, **1** `audit_logs`; kedua instance mengembalikan `household_id` identik. |
| 4 | **Retry setelah timeout pasca-commit** | Kirim request ke instance A dengan `AbortController` timeout sisi klien sesudah DB commit (atau uji langsung dengan `idempotencyKey` yang sudah ada di DB), lalu retry ke instance B | Berisiko konflik UX jika > 60 detik atau duplikat jika direct RPC | Lulus tanpa jendela 60s: instance B menemukan `idempotency_key` di DB, memvalidasi kesamaan payload, mengembalikan `household_id` semula (`replayed: true`). |
| 5 | **2 request dengan payload berbeda** | (a) `idempotencyKey` **sama**, `name`/`timezone` **berbeda**; (b) `idempotencyKey` **berbeda**, `name` **berbeda** | (a) **GAGAL (`IDEM-03`)**: cache mengembalikan `householdId` lama tanpa error; (b) membuat 2 household terpisah | (a) Ditolak **`IDEMPOTENCY_KEY_CONFLICT`**; (b) berhasil membuat 2 household berbeda secara sengaja. |

---

## 5. Evaluasi Keamanan Streamed `NEXT_REDIRECT`

Dilakukan inspeksi *read-only* terhadap payload HTTP aktual dari production build `next start` (`127.0.0.1:3116`) menggunakan cookie `@supabase/ssr` `sec-admin-kos1@kosmate.test` (Ani):

| Rute Uji | HTTP Status | `Cache-Control` | Temuan Body HTML | Status Keamanan |
| --- | :---: | --- | --- | :---: |
| `GET /onboarding` (user sudah punya kos) | `200` | `private, no-cache, no-store, max-age=0, must-revalidate` | `containsSkeleton: true`, `containsForm: false`, `containsActiveHouseholdIdKey: false`, `NEXT_REDIRECT;replace;/h/4ad73eef-86bf-470f-b49a-0c587206901e;307;` | **AMAN** — tidak ada form/data sensitif bocor; `Cache-Control` mencegah caching CDN/proxy. |
| `GET /h/<foreignHouseholdId>` (milik Eka, diakses Ani) | `200` | `private, no-cache, no-store, max-age=0, must-revalidate` | `containsSkeleton: true`, `containsForeignName: false`, `containsForeignEmail: false`, `containsAdminBadge: false`, `NEXT_REDIRECT;replace;/onboarding?error=household_access_denied;307;` (`containsForeignIdInBody: true` hanya berasal dari URL request milik caller sendiri) | **AMAN** — RLS (`households_select_member`, `hm_select_member`) mengembalikan kosong sebelum `redirect()` dipanggil; tidak ada satu pun atribut household asing yang bocor. |

*(Catatan: status HTTP `200` berasal dari perilaku standar Next.js App Router ketika `loading.tsx` membungkus halaman dalam Suspense streaming. Ini **aman dari sisi kebocoran data**, namun bila dibutuhkan kode status HTTP `307` murni pada header respons, pemeriksaan redirect perlu dipindahkan ke luar boundary `loading.tsx` / layout non-streaming atau ke middleware/Route Handler.)*

---

## 6. Kesimpulan Apakah Idempotency Dijamin Lintas-Instance

**TIDAK.** Pada kondisi kode dan database saat ini:
- Deduplikasi **terjamin hanya di dalam satu proses Node.js** (`inFlightUserLocks` + `idempotencyCache`).
- Deduplikasi lintas-instance bersifat **best-effort untuk request berurutan** melalui jendela 60 detik di `service.ts` dan **gagal** untuk request paralel lintas-instance maupun panggilan direct RPC.

Oleh karena itu, status audit terarah Phase 2C ditetapkan sebagai: **`FAIL`**.

---

## 7. Rekomendasi Perbaikan (Belum Diterapkan — Menunggu Persetujuan)

Untuk menaikkan status audit ke **`PASS`**, usulkan migrasi maju non-destruktif **`00009_household_creation_idempotency.sql`** dan penyelarasan kode aplikasi (mengikuti pola idempotency yang sudah terbukti pada `record_settlement`):

1. **Tambahkan `idempotency_key` pada PostgreSQL:**
   - Tambahkan kolom nullable `idempotency_key UUID UNIQUE` pada `public.households` (atau tabel khusus `public.household_creation_idempotency` bila ingin menyimpan TTL & hash payload terpisah).
2. **Perbarui `public.create_household_with_admin` (signature backward-compatible dengan `DEFAULT NULL` atau versi baru dengan `p_idempotency_key UUID`):**
   - Ambil transaction-level advisory lock per user:
     ```sql
     PERFORM pg_catalog.pg_advisory_xact_lock(
       pg_catalog.hashtextextended(v_uid::TEXT, 202602)
     );
     ```
   - Bila `p_idempotency_key` sudah tercatat:
     - Verifikasi `created_by = v_uid` dan kesamaan payload (`normalized name`, `timezone`, `description`, `address`).
     - Jika cocok -> kembalikan `household_id` lama (`replayed = true`).
     - Jika tidak cocok -> `RAISE EXCEPTION 'IDEMPOTENCY_KEY_CONFLICT'`.
   - Opsional (defense-in-depth bila `p_idempotency_key IS NULL`): periksa di dalam lock yang sama apakah user sudah membuat household aktif dengan `lower(btrim(name))` yang sama dalam 60 detik memakai **`pg_catalog.now()`** (menghilangkan *clock skew* Node vs Postgres).
3. **Perbaiki `service.ts` & `rpc.ts`:**
   - Kirim `p_idempotency_key` ke RPC (wajib dari form `/onboarding`).
   - Pastikan cache lokal (jika masih dipertahankan) ikut mencocokkan fingerprint payload, atau cukup andalkan database sebagai *single source of truth* agar tidak ada perbedaan perilaku antar-instance.
4. **Tambahkan Pengujian Lintas-Instance Nyata:**
   - Jalankan ke-5 skenario pada Bagian 4.2, termasuk **2 proses server Node.js terpisah** (`port 3201` & `3202`) terhadap database branch/ephemeral.
5. **Opsional (Prioritas Rendah — `REDIR-01`):**
   - Jika menginginkan respons HTTP `307` murni (bukan streamed `200` + `NEXT_REDIRECT`) pada `/onboarding` dan `/h/[householdId]`, hapus/turunkan boundary `loading.tsx` agar `redirect()` berjalan sebelum HTTP header di-flush.
